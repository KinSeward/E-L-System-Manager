import { MessageFlags } from 'discord.js';
import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  Guild,
  GuildMember,
  Message,
  MessageCreateOptions,
  Role,
} from 'discord.js';

const commandRestrictedThreadIds = new Set<string>();

/** A slash command interaction from a guild the bot has cached. Every command is guild-only. */
export type GuildCommandInteraction = ChatInputCommandInteraction<'cached'>;

export type GuildRepliableInteraction = GuildCommandInteraction | ButtonInteraction<'cached'>;

export function registerCommandRestrictedThread(threadId: string) {
  commandRestrictedThreadIds.add(threadId);
}

export function unregisterCommandRestrictedThread(threadId: string) {
  commandRestrictedThreadIds.delete(threadId);
}

/** Sends to a guild channel by ID. Rejects if the channel is missing or cannot be sent to. */
export async function sendToChannel(guild: Guild, channelId: string, payload: string | MessageCreateOptions): Promise<Message> {
  const channel = guild.channels.cache.get(channelId);
  if (!channel?.isSendable()) throw new Error(`Channel ${channelId} is missing or cannot be sent to`);
  return channel.send(payload);
}

/** Gets a cached guild member, throwing if they are not cached (the old code crashed in the same situation). */
export function requireMember(guild: Guild, userId: string): GuildMember {
  const member = guild.members.cache.get(userId);
  if (!member) throw new Error(`Member ${userId} is not cached in guild ${guild.id}`);
  return member;
}

/** DMs a user by ID. Resolves to false instead of rejecting when they cannot be messaged (DMs closed, left, etc.). */
export async function dmUser(client: Client, userId: string, content: string): Promise<boolean> {
  try {
    await client.users.send(userId, content);
    return true;
  } catch {
    console.log(`Could not DM user ${userId}`);
    return false;
  }
}

/** Gets a cached guild role, throwing if it does not exist. */
export function requireRole(guild: Guild, roleId: string): Role {
  const role = guild.roles.cache.get(roleId);
  if (!role) throw new Error(`Role ${roleId} does not exist in guild ${guild.id}`);
  return role;
}

/**
 * Adapts a guild-only handler to the signature Sapphire expects for a subcommand. Errors it throws are answered by
 * src/listeners/commands/chatInputSubcommandError.ts.
 */
export function guildOnly(handler: (interaction: GuildCommandInteraction) => Promise<unknown>) {
  return async (interaction: ChatInputCommandInteraction): Promise<void> => {
    if (!interaction.inCachedGuild()) {
      console.error(
        `Cannot run /${interaction.commandName}: guild ${interaction.guildId ?? '(DM)'} is not cached by the bot`,
      );
      await interaction.reply({
        content: "I couldn't access this server in the bot's cache, so I couldn't run this command. Please try again or contact an administrator.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (commandRestrictedThreadIds.has(interaction.channelId)) {
      await interaction.reply({
        content: 'Slash commands are disabled in active Poker tables. Use the Poker table buttons instead.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await handler(interaction);
  };
}
