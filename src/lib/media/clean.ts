// Ports of textEncode, cleanInteraction, isEmpty and maxFileSize from esmBot src/utils/misc.ts
// (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import { GuildPremiumTier, type ChatInputCommandInteraction, type Guild } from 'discord.js';

/** Escapes text for Pango markup, and turns typed \n, \: and \, into a newline, : and ,. */
export function textEncode(string: string) {
  return string
    .replaceAll('&', '&amp;')
    .replaceAll('>', '&gt;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replaceAll('\\n', '\n')
    .replaceAll('\\:', ':')
    .replaceAll('\\,', ',');
}

/** Replaces custom emoji, user, role and channel mentions with readable names, then escapes for Pango. */
export function cleanInteraction(interaction: ChatInputCommandInteraction, content: string) {
  let cleanContent = content?.replace(/<a?(:\w+:)[0-9]+>/g, '$1') || '';

  const author = interaction.user;
  let authorName = author.username;
  const authorNick = interaction.inCachedGuild() ? interaction.member.nickname : null;
  if (authorNick) authorName = authorNick;
  cleanContent = cleanContent.replace(new RegExp(`<@!?${author.id}>`, 'g'), `@${authorName}`);

  const resolved = interaction.options.resolved;
  for (const [id, mention] of resolved?.members ?? []) {
    const nick = !mention ? null : 'nickname' in mention ? mention.nickname : mention.nick;
    if (nick) {
      cleanContent = cleanContent.replace(new RegExp(`<@!?${id}>`, 'g'), `@${nick}`);
    }
    const username = resolved?.users?.get(id)?.username;
    if (username) cleanContent = cleanContent.replace(new RegExp(`<@!?${id}>`, 'g'), `@${username}`);
  }

  if (interaction.guildId && resolved?.roles && resolved.roles.size > 0) {
    for (const [id, role] of resolved.roles) {
      const roleName = role ? role.name : 'deleted-role';
      cleanContent = cleanContent.replace(new RegExp(`<@&${id}>`, 'g'), `@${roleName}`);
    }
  }

  for (const [id, channel] of resolved?.channels ?? []) {
    if (channel && 'name' in channel && channel.name) {
      cleanContent = cleanContent.replace(`<#${id}>`, `#${channel.name}`);
    }
  }

  return textEncode(cleanContent);
}

export function isEmpty(string: string) {
  return string.length === 0 || string.replace(/[\s⠀\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, '').length === 0;
}

export function maxFileSize(guild: Guild | null) {
  let fileSize = 20971520;
  switch (guild?.premiumTier) {
    case GuildPremiumTier.Tier2:
      fileSize = 52428800;
      break;
    case GuildPremiumTier.Tier3:
      fileSize = 104857600;
      break;
  }
  return fileSize;
}

export function random<T>(array: T[]) {
  return array[Math.floor(Math.random() * array.length)];
}
