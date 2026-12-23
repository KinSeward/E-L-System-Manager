import { container } from '@sapphire/framework';
import { ContainerBuilder, type Guild, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { UniqueConstraintError } from 'sequelize';
import { GUILD_ID } from '../../lib/constants';
import { sequelize } from '../../lib/database/connections';
import { UserData } from '../../lib/database/models';
import type { GuildRepliableInteraction } from '../../lib/discord';
import { recordEvent } from '../../lib/events';
import { claimLegacyTokens } from '../../lib/legacyTokens';
import { exchangeRobloxAuthorizationCode, getRobloxOAuthConfig, type RobloxAccount } from '../../lib/robloxOAuth';
import { clearUnverifiedRole } from '../../lib/verifyDrive';
import { syncMemberRoles, syncResultContainer } from '../user/update';

export const verificationLifetimeMs = 10 * 60 * 1000;

export function statusContainer(text: string) {
  return new ContainerBuilder().setAccentColor(0xa77a2a).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export function editStatus(interaction: GuildRepliableInteraction, container: ContainerBuilder) {
  return interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch((err) => {
    console.error(`Failed to edit verify message: ${err}`);
  });
}

interface PendingVerification {
  discordId: string;
  guildId: string;
  codeVerifier: string;
  hadExistingLink: boolean;
  interaction: GuildRepliableInteraction;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingVerification>();
const pendingByUser = new Map<string, string>();

export function trackPendingVerification(
  state: string,
  codeVerifier: string,
  interaction: GuildRepliableInteraction,
  expiresAt: Date,
  hadExistingLink: boolean,
) {
  const previousState = pendingByUser.get(interaction.user.id);
  if (previousState) {
    const previous = pending.get(previousState);
    if (previous) {
      clearTimeout(previous.timer);
      pending.delete(previousState);
      const message = previous.hadExistingLink
        ? `A newer verification link was started. Your current Roblox link is unchanged; use the new link to continue.`
        : `A newer verification link was started. Use that link to continue.`;
      void editStatus(previous.interaction, statusContainer(message));
    }
  }

  const entry: PendingVerification = {
    discordId: interaction.user.id,
    guildId: interaction.guildId ?? GUILD_ID,
    codeVerifier,
    hadExistingLink,
    interaction,
    timer: setTimeout(
      () => {
        if (pending.get(state) !== entry) return;
        pending.delete(state);
        if (pendingByUser.get(entry.discordId) === state) pendingByUser.delete(entry.discordId);
        const message = entry.hadExistingLink
          ? `This relink expired. Your current Roblox link is unchanged. Press **Relink** to try again.`
          : `This link expired. Press **Verify** to get a new one.`;
        void editStatus(interaction, statusContainer(message));
      },
      Math.max(0, expiresAt.getTime() - Date.now()),
    ),
  };
  entry.timer.unref();
  pending.set(state, entry);
  pendingByUser.set(entry.discordId, state);
}

function takePending(state: string): PendingVerification | null {
  const entry = pending.get(state);
  if (!entry) return null;
  clearTimeout(entry.timer);
  pending.delete(state);
  if (pendingByUser.get(entry.discordId) === state) pendingByUser.delete(entry.discordId);
  return entry;
}

export interface VerificationCallbackResult {
  status: number;
  message: string;
}

export async function completeRobloxVerification(
  state: string | null,
  code: string | null,
  oauthError: string | null,
): Promise<VerificationCallbackResult> {
  const entry = state ? takePending(state) : null;
  if (!entry) {
    return { status: 410, message: `This verification link expired or was already used. Return to Discord and press **Verify** again.` };
  }

  if (oauthError) {
    const message = entry.hadExistingLink
      ? oauthError === 'access_denied'
        ? `You cancelled on Roblox. Your current Roblox link is unchanged. Press **Relink** to try again.`
        : `Roblox could not verify your account. Your current Roblox link is unchanged. Press **Relink** to try again.`
      : oauthError === 'access_denied'
        ? `You cancelled on Roblox, so nothing changed. Press **Verify** to try again.`
        : `Roblox could not verify your account. Press **Verify** to try again.`;
    await editStatus(entry.interaction, statusContainer(message));
    return { status: oauthError === 'access_denied' ? 200 : 400, message };
  }
  if (!code) {
    const message = entry.hadExistingLink
      ? `Roblox did not complete the relink. Your current Roblox link is unchanged. Press **Relink** to try again.`
      : `Roblox did not return an authorization code, so you are NOT verified. Press **Verify** to try again.`;
    await editStatus(entry.interaction, statusContainer(message));
    return { status: 400, message };
  }

  let account: RobloxAccount;
  try {
    const config = getRobloxOAuthConfig();
    if (!config) throw new Error('Roblox OAuth is not configured');
    account = await exchangeRobloxAuthorizationCode(config, code, entry.codeVerifier);
  } catch (error) {
    console.error(`Roblox OAuth verification failed for Discord user ${entry.discordId}`, error);
    const message = entry.hadExistingLink
      ? `Something went wrong relinking with Roblox. Your current Roblox link is unchanged; press **Relink** and try again.`
      : `Something went wrong verifying with Roblox, so you are NOT verified. Press **Verify** and try again.`;
    await editStatus(entry.interaction, statusContainer(message));
    return { status: 502, message };
  }

  let previousRobloxId: string | null;
  try {
    previousRobloxId = await saveLocalLink(entry.discordId, account.robloxId);
  } catch (error) {
    if (error instanceof RobloxAccountAlreadyLinkedError) {
      const message = entry.hadExistingLink
        ? `That Roblox account is already linked to another member. Your current Roblox link is unchanged.`
        : `That Roblox account is already linked to another member.`;
      await editStatus(entry.interaction, statusContainer(message));
      return { status: 409, message };
    }
    console.error(`Failed to store Roblox ${account.robloxId} for Discord user ${entry.discordId}`, error);
    const message = entry.hadExistingLink
      ? `Something went wrong saving the new Roblox account. Your current Roblox link is unchanged; press **Relink** and try again.`
      : `Something went wrong saving your Roblox account, so you are NOT verified. Press **Verify** and try again.`;
    await editStatus(entry.interaction, statusContainer(message));
    return { status: 500, message };
  }

  let carriedOverNote = '';
  if (previousRobloxId !== account.robloxId) {
    const carriedOver = await claimLegacyTokens(entry.discordId, account.robloxId).catch((error) => {
      console.error(`Failed to claim legacy tokens for ${entry.discordId} (Roblox ${account.robloxId})`, error);
      return 0;
    });
    void recordEvent('member_verified', {
      actorId: entry.discordId,
      subjectId: entry.discordId,
      meta: { legacyTokens: carriedOver, via: 'roblox-oauth', previousRobloxId },
    });
    if (carriedOver > 0) carriedOverNote = `${carriedOver} tokens from the old spreadsheet have been added to your balance.`;
  }

  const guild: Guild | undefined =
    entry.interaction.guild ?? container.client?.guilds.cache.get(entry.guildId) ?? container.client?.guilds.cache.get(GUILD_ID);
  const member = guild ? await guild.members.fetch(entry.discordId).catch(() => null) : null;
  if (!guild || !member) {
    const message = `You are verified as ${account.username}. Go back to Discord and press Verify to apply your roles.`;
    await editStatus(entry.interaction, statusContainer(message));
    return { status: 200, message };
  }

  await clearUnverifiedRole(guild, entry.discordId);
  const synced = await syncMemberRoles(guild, entry.discordId, account.robloxId).catch((error) => {
    console.error(`Failed to sync roles for ${entry.discordId} after verifying`, error);
    return null;
  });
  if (synced) {
    await editStatus(entry.interaction, syncResultContainer(synced, carriedOverNote));
    return {
      status: 200,
      message: `You are verified as ${account.username} and your roles have been updated. You can close this page and go back to Discord.`,
    };
  }

  const message = `You are verified as ${account.username}, but your roles could not be updated. Press Verify on the panel again to retry.${carriedOverNote ? ` ${carriedOverNote}` : ''}`;
  await editStatus(entry.interaction, statusContainer(message));
  return { status: 200, message };
}

export class RobloxAccountAlreadyLinkedError extends Error {
  public constructor() {
    super('This Roblox account is already linked to another member');
    this.name = 'RobloxAccountAlreadyLinkedError';
  }
}

async function saveLocalLink(discordId: string, robloxId: string): Promise<string | null> {
  try {
    return await sequelize.transaction(async (transaction) => {
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:robloxId)::bigint)', {
        replacements: { robloxId },
        transaction,
      });
      const [row] = await UserData.findOrCreate({ where: { userId: discordId }, transaction });
      const previous = row.robloxId ?? null;
      if (previous === robloxId) return previous;

      const existingOwners = await UserData.findAll({ where: { robloxId }, attributes: ['userId'], transaction });
      if (existingOwners.some((owner) => owner.userId !== discordId)) throw new RobloxAccountAlreadyLinkedError();

      await row.update({ robloxId }, { transaction });
      return previous;
    });
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      const existingOwner = await UserData.findOne({ where: { robloxId } });
      if (existingOwner && existingOwner.userId !== discordId) throw new RobloxAccountAlreadyLinkedError();
    }
    throw error;
  }
}
