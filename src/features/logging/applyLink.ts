// Applies link events from Callisto Verify (POST /hooks/verify). The service owns the Discord <-> Roblox link;
// users.robloxId is the bot's copy of it. A new link also pays legacy tokens and syncs the member's roles, and the
// member's ephemeral "Verify with Roblox" message (if they started from Discord) is updated with the result.
import { container } from '@sapphire/framework';
import { ContainerBuilder, type Guild, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { Op } from 'sequelize';
import { GUILD_ID } from '../../lib/constants';
import { sequelize } from '../../lib/database/connections';
import { UserData } from '../../lib/database/models';
import type { GuildRepliableInteraction } from '../../lib/discord';
import { recordEvent } from '../../lib/events';
import { claimLegacyTokens } from '../../lib/legacyTokens';
import type { VerifyEvent } from '../../lib/verifyService';
import { clearUnverifiedRole } from '../../lib/verifyDrive';
import { syncMemberRoles, syncResultContainer } from '../user/update';

// The verify message is Components V2, so later edits can't use `content`; they swap in a text container instead.
export function statusContainer(text: string) {
  return new ContainerBuilder().setAccentColor(0xa77a2a).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

// Edits the ephemeral verify message and never throws (the interaction token may have expired or the message been dismissed).
export function editStatus(interaction: GuildRepliableInteraction, container: ContainerBuilder) {
  return interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch((err) => {
    console.error(`Failed to edit verify message: ${err}`);
  });
}

interface PendingVerification {
  interaction: GuildRepliableInteraction;
  timer: ReturnType<typeof setTimeout>;
}

// Members who pressed Verify and have not come back from Roblox yet, keyed by the link session's state. Kept in
// memory: after a restart the link still works, the member just doesn't see their ephemeral message update.
const pending = new Map<string, PendingVerification>();

/** Remembers whose message to update when the service reports back. Edits it to "expired" if nothing arrives. */
export function trackPendingVerification(state: string, interaction: GuildRepliableInteraction, expiresAt: Date) {
  // Discord interaction tokens last 15 minutes; the service's links expire in 10.
  const timer = setTimeout(() => {
    if (pending.delete(state)) void editStatus(interaction, statusContainer(`This link expired. Press **Verify** to get a new one.`));
  }, Math.max(0, expiresAt.getTime() - Date.now()));
  timer.unref();
  pending.set(state, { interaction, timer });
}

function takePending(state: string | undefined): GuildRepliableInteraction | null {
  if (!state) return null;
  const entry = pending.get(state);
  if (!entry) return null;
  clearTimeout(entry.timer);
  pending.delete(state);
  return entry.interaction;
}

const NOT_SAVED = `Something went wrong saving your Roblox account, so you are NOT verified. Press **Verify** and try again, or contact a manager.`;

const FAILED: Record<'taken' | 'cancelled' | 'error', { discord: string; page: string }> = {
  taken: {
    discord: `That Roblox account is already linked to another member.`,
    page: `That Roblox account is already linked to another Discord member.`,
  },
  cancelled: {
    discord: `You cancelled on Roblox, so nothing changed. Press **Verify** to try again.`,
    page: `You cancelled on Roblox, so nothing changed. Go back to Discord and press Verify to try again.`,
  },
  error: {
    discord: `Something went wrong talking to Roblox, so you are NOT verified. Press **Verify** and try again.`,
    page: `Something went wrong talking to Roblox. Go back to Discord and press Verify to try again.`,
  },
};

/** Handles one event. Returns the message the verify site shows the member, when there is one. */
export async function applyVerifyEvent(event: VerifyEvent): Promise<{ message?: string }> {
  if (event.type === 'link.failed') {
    const interaction = takePending(event.state);
    if (interaction) await editStatus(interaction, statusContainer(FAILED[event.reason].discord));
    return { message: FAILED[event.reason].page };
  }

  if (event.type === 'link.deleted') {
    // Only clear our copy if it still points at the account that was unlinked. Roles are left alone, as with
    // /admin clear-user; a verification drive picks up members who stay unlinked.
    const [cleared] = await UserData.update({ robloxId: null }, { where: { userId: event.discordId, robloxId: event.robloxId } });
    console.log(`Callisto Verify unlinked ${event.discordId} from Roblox ${event.robloxId} (${cleared} local rows cleared)`);
    return {};
  }

  // link.created, link.updated, link.confirmed
  const interaction = takePending(event.state);
  const guild: Guild | undefined = interaction?.guild ?? container.client?.guilds.cache.get(GUILD_ID);
  let previous: string | null;
  try {
    previous = await saveLocalLink(event.discordId, event.robloxId);
  } catch (err) {
    console.error(`Failed to store Roblox ${event.robloxId} for ${event.discordId}: ${err}`);
    if (interaction) await editStatus(interaction, statusContainer(NOT_SAVED));
    throw err; // the service retries the webhook
  }

  // Pay out tokens carried over from the old spreadsheet the first time this Roblox account is linked here.
  // A failure must not undo the link; running the import script with --commit again pays anyone missed.
  let carriedOverNote = '';
  if (previous !== event.robloxId) {
    const carriedOver = await claimLegacyTokens(event.discordId, event.robloxId).catch((err) => {
      console.error(`Failed to claim legacy tokens for ${event.discordId} (Roblox ${event.robloxId}): ${err}`);
      return 0;
    });
    void recordEvent('member_verified', {
      actorId: event.discordId,
      subjectId: event.discordId,
      meta: { legacyTokens: carriedOver, via: 'callisto-verify', previousRobloxId: previous },
    });
    if (carriedOver > 0) carriedOverNote = `${carriedOver} tokens from the old spreadsheet have been added to your balance.`;
  }

  const member = guild ? await guild.members.fetch(event.discordId).catch(() => null) : null;
  if (!guild || !member) {
    // Linked from the website or the verify site by someone who isn't in the server (yet). Their roles are synced
    // when they press Verify after joining.
    return { message: `You are verified as ${event.robloxUsername}.` };
  }

  // Drop the verification drive's Unverified role, if there is a drive running. Never throws.
  await clearUnverifiedRole(guild, event.discordId);
  // Apply nickname and rank roles right away. A failure doesn't undo the link; pressing Verify again retries it.
  const synced = await syncMemberRoles(guild, event.discordId, event.robloxId).catch((err) => {
    console.error(`Failed to sync roles for ${event.discordId} after verifying: ${err}`);
    return null;
  });
  if (interaction) {
    await editStatus(
      interaction,
      synced
        ? syncResultContainer(synced, carriedOverNote)
        : statusContainer(
            `You are now verified as ${event.robloxUsername}, but your roles could not be updated. Press **Verify** on the verification panel again to retry.${carriedOverNote ? `\n${carriedOverNote}` : ''}`,
          ),
    );
  }
  return {
    message: synced
      ? `You are verified as ${event.robloxUsername} and your roles have been updated. You can close this page and go back to Discord.`
      : `You are verified as ${event.robloxUsername}. Go back to Discord and press Verify again to get your roles.`,
  };
}

/**
 * Points users.robloxId at the account. Callisto Verify guarantees one Discord account per Roblox account, so any
 * other row still holding this Roblox ID is stale and is cleared first (the unique index would refuse it otherwise).
 * Returns the Roblox ID the member had before, if any.
 */
async function saveLocalLink(discordId: string, robloxId: string): Promise<string | null> {
  return sequelize.transaction(async (transaction) => {
    const [row] = await UserData.findOrCreate({ where: { userId: discordId }, transaction });
    const previous = row.robloxId ?? null;
    if (previous === robloxId) return previous;
    const [freed] = await UserData.update(
      { robloxId: null },
      { where: { robloxId, userId: { [Op.ne]: discordId } }, transaction },
    );
    if (freed) console.log(`Roblox ${robloxId} moved to ${discordId}; cleared it from ${freed} stale row(s)`);
    await UserData.update({ robloxId }, { where: { userId: discordId }, transaction });
    return previous;
  });
}
