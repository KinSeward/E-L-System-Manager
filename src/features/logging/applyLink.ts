import { container } from '@sapphire/framework';
import { ContainerBuilder, type Guild, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { UniqueConstraintError } from 'sequelize';
import { GUILD_ID } from '../../lib/constants';
import { sequelize } from '../../lib/database/connections';
import { UserData } from '../../lib/database/models';
import type { GuildRepliableInteraction } from '../../lib/discord';
import { recordEvent } from '../../lib/events';
import { claimLegacyTokens } from '../../lib/legacyTokens';
import type { RobloxAccount } from '../../lib/robloxOAuth';
import { clearUnverifiedRole } from '../../lib/verifyDrive';
import { syncMemberRoles, syncResultContainer } from '../user/update';

export const verificationLifetimeMs = 10 * 60 * 1000;

const verificationPollIntervalMs = 2500;

export function statusContainer(text: string) {
  return new ContainerBuilder().setAccentColor(0xa77a2a).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export function editStatus(interaction: GuildRepliableInteraction, container: ContainerBuilder) {
  return interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch((err) => {
    console.error(`Failed to edit verify message: ${err}`);
  });
}

interface PendingVerification {
  state: string;
  discordId: string;
  guildId: string;
  expiresAt: Date;
  hadExistingLink: boolean;
  interaction: GuildRepliableInteraction;
}

const pending = new Map<string, PendingVerification>();
const pendingByUser = new Map<string, string>();

export async function trackPendingVerification(
  state: string,
  interaction: GuildRepliableInteraction,
  expiresAt: Date,
  hadExistingLink: boolean,
) {
  const discordId = interaction.user.id;
  const previousState = pendingByUser.get(discordId);
  if (previousState) {
    const previous = pending.get(previousState);
    if (previous) {
      pending.delete(previousState);
      pendingByUser.delete(discordId);
      const message = previous.hadExistingLink
        ? `A newer verification link was started. Your current Roblox link is unchanged; use the new link to continue.`
        : `A newer verification link was started. Use that link to continue.`;
      void editStatus(previous.interaction, statusContainer(message));
    }
  }

  await sequelize.query('DELETE FROM pending_verifications WHERE discord_id = :discordId', {
    replacements: { discordId },
  });
  await sequelize.query(
    'INSERT INTO pending_verifications (state, discord_id, expires_at) VALUES (:state, :discordId, :expiresAt)',
    {
      replacements: { state, discordId, expiresAt },
    },
  );

  const entry: PendingVerification = {
    state,
    discordId,
    guildId: interaction.guildId ?? GUILD_ID,
    expiresAt,
    hadExistingLink,
    interaction,
  };
  pending.set(state, entry);
  pendingByUser.set(discordId, state);
  void pollVerification(entry);
}

async function pollVerification(entry: PendingVerification) {
  let lastErrorAt = 0;
  while (pending.get(entry.state) === entry) {
    try {
      const [statusRows] = (await sequelize.query(
        `SELECT EXISTS (
                  SELECT 1 FROM pending_verifications
                   WHERE state = :state AND discord_id = :discordId
                ) AS "isPending",
                (SELECT roblox_id FROM verified_users
                  WHERE discord_id = :discordId AND oauth_state = :state
                  LIMIT 1) AS "robloxId",
                (SELECT roblox_username FROM verified_users
                  WHERE discord_id = :discordId AND oauth_state = :state
                  LIMIT 1) AS username`,
        { replacements: { discordId: entry.discordId, state: entry.state } },
      )) as [{ isPending: boolean; robloxId: string | null; username: string | null }[], unknown];

      if (pending.get(entry.state) !== entry) return;
      const status = statusRows[0];
      if (status?.robloxId && status.username) {
        const account = { robloxId: status.robloxId, username: status.username };
        if (!/^\d+$/.test(account.robloxId) || !account.username) {
          console.error(`Supabase returned an invalid verified account for Discord user ${entry.discordId}`);
          await editStatus(entry.interaction, statusContainer(`The verification callback returned invalid account data. Please try again.`));
          removePending(entry);
          return;
        }
        await completeVerifiedAccount(entry, account);
        removePending(entry);
        return;
      }

      if (Date.now() >= entry.expiresAt.getTime()) {
        await deletePendingState(entry.state).catch((error) =>
          console.error(`Failed to remove expired Roblox verification state for ${entry.discordId}`, error),
        );
        const message = entry.hadExistingLink
          ? `This relink expired. Your current Roblox link is unchanged. Press **Relink** to try again.`
          : `This link expired. Press **Verify** to get a new one.`;
        await editStatus(entry.interaction, statusContainer(message));
        removePending(entry);
        return;
      }

      if (!status?.isPending) {
        const message = entry.hadExistingLink
          ? `Roblox did not complete the relink. Your current Roblox link is unchanged. Press **Relink** to try again.`
          : `Roblox did not complete verification. Press **Verify** to try again.`;
        await editStatus(entry.interaction, statusContainer(message));
        removePending(entry);
        return;
      }
    } catch (error) {
      if (Date.now() - lastErrorAt >= 15_000) {
        console.error(`Could not check Supabase verification for Discord user ${entry.discordId}`, error);
        lastErrorAt = Date.now();
      }
    }

    await new Promise((resolve) => setTimeout(resolve, verificationPollIntervalMs));
  }
}

function removePending(entry: PendingVerification) {
  if (pending.get(entry.state) !== entry) return;
  pending.delete(entry.state);
  if (pendingByUser.get(entry.discordId) === entry.state) pendingByUser.delete(entry.discordId);
}

async function deletePendingState(state: string) {
  await sequelize.query('DELETE FROM pending_verifications WHERE state = :state', {
    replacements: { state },
  });
}

async function completeVerifiedAccount(entry: PendingVerification, account: RobloxAccount) {
  let previousRobloxId: string | null;
  try {
    previousRobloxId = await saveLocalLink(entry.discordId, account.robloxId);
  } catch (error) {
    if (error instanceof RobloxAccountAlreadyLinkedError) {
      const message = entry.hadExistingLink
        ? `That Roblox account is already linked to another member. Your current Roblox link is unchanged.`
        : `That Roblox account is already linked to another member.`;
      await editStatus(entry.interaction, statusContainer(message));
      return;
    }
    console.error(`Failed to store Roblox ${account.robloxId} for Discord user ${entry.discordId}`, error);
    const message = entry.hadExistingLink
      ? `Something went wrong saving the new Roblox account. Your current Roblox link is unchanged; press **Relink** and try again.`
      : `Something went wrong saving your Roblox account, so you are NOT verified. Press **Verify** and try again.`;
    await editStatus(entry.interaction, statusContainer(message));
    return;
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
    await editStatus(
      entry.interaction,
      statusContainer(`You are verified as ${account.username}. Go back to Discord and press Verify to apply your roles.`),
    );
    return;
  }

  try {
    await clearUnverifiedRole(guild, entry.discordId);
    const synced = await syncMemberRoles(guild, entry.discordId, account.robloxId);
    await editStatus(entry.interaction, syncResultContainer(synced, carriedOverNote));
  } catch (error) {
    console.error(`Failed to sync roles for ${entry.discordId} after verifying`, error);
    const message = `You are verified as ${account.username}, but your roles could not be updated. Press Verify on the panel again to retry.${carriedOverNote ? ` ${carriedOverNote}` : ''}`;
    await editStatus(entry.interaction, statusContainer(message));
  }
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
