// /admin api-key create|list|revoke: keys for the public token API (src/lib/api). The key is shown once, ephemerally.
import { type AutocompleteInteraction, MessageFlags } from 'discord.js';
import { Op } from 'sequelize';
import { createApiKey, KEY_CACHE_MS, revokeApiKey } from '../../lib/api/keys';
import { API_DOCS_URL } from '../../lib/api/limits';
import { CHANNELS } from '../../lib/constants';
import { ApiKey } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';
import { isAdmin, isDeveloper } from '../../lib/permissions';

const timestamp = (date: Date) => `<t:${Math.floor(date.getTime() / 1000)}:R>`;

export async function createKey(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const name = interaction.options.getString('name', true).trim().slice(0, 100);
  if (!name) return interaction.editReply('Give the key a name, such as the game it is for.');
  const { key, row } = await createApiKey(name, interaction.user.id);

  await interaction.editReply(
    [
      `Created API key **${row.name}**. This is the only time it is shown, so copy it now:`,
      '```',
      key,
      '```',
      `Send it to the game's developers privately along with the docs: ${API_DOCS_URL}`,
      'They should store it in Roblox Secrets and use it only from server Scripts. It can read balances and award tokens.',
    ].join('\n'),
  );
  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
    embeds: [
      elEmbed()
        .setTitle('Token API Key Created')
        .setDescription(`Action performed by <@${interaction.user.id}>`)
        .addFields({ name: 'Name', value: row.name, inline: true }, { name: 'Key', value: `\`${row.prefix}…\``, inline: true })
        .setTimestamp(),
    ],
  }).catch((error) => console.error('Failed to log API key creation', error));
}

export async function listKeys(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const keys = await ApiKey.findAll({ order: [['createdAt', 'ASC']] });
  if (keys.length === 0) return interaction.editReply('There are no API keys yet. Create one with `/admin api-key create`.');
  const lines = keys.map((key) => {
    const status = key.revokedAt ? `revoked ${timestamp(key.revokedAt)}` : 'active';
    const used = key.lastUsedAt ? `last used ${timestamp(key.lastUsedAt)}` : 'never used';
    return `**${key.name}** \`${key.prefix}…\` · ${status} · ${used} · created by <@${key.createdBy}> ${timestamp(key.createdAt)}`;
  });
  await interaction.editReply({
    embeds: [elEmbed().setTitle('Token API Keys').setDescription(lines.join('\n').slice(0, 4000)).setFooter({ text: API_DOCS_URL })],
  });
}

export async function revokeKey(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const id = interaction.options.getString('key', true);
  const row = /^[0-9a-f-]{36}$/i.test(id) ? await revokeApiKey(id) : null;
  if (!row) return interaction.editReply('No active key matches. Pick one from the list as you type.');

  await interaction.editReply(`Revoked **${row.name}** (\`${row.prefix}…\`). It stops working within ${KEY_CACHE_MS / 1000} seconds.`);
  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
    embeds: [
      elEmbed()
        .setTitle('Token API Key Revoked')
        .setDescription(`Action performed by <@${interaction.user.id}>`)
        .addFields({ name: 'Name', value: row.name, inline: true }, { name: 'Key', value: `\`${row.prefix}…\``, inline: true })
        .setTimestamp(),
    ],
  }).catch((error) => console.error('Failed to log API key revocation', error));
}

/** Suggests active keys for /admin api-key revoke, by name or prefix. Only admins and developers see any. */
export async function autocompleteActiveKeys(interaction: AutocompleteInteraction) {
  // Preconditions do not run for autocomplete, so check here that the key names are not shown to anyone else.
  const member = interaction.inCachedGuild() ? interaction.member : null;
  if (!member || !(isAdmin(member) || isDeveloper(member.id))) return interaction.respond([]);
  const typed = interaction.options.getFocused().trim();
  const keys = await ApiKey.findAll({
    where: {
      revokedAt: null,
      ...(typed ? { [Op.or]: [{ name: { [Op.iLike]: `%${typed}%` } }, { prefix: { [Op.startsWith]: typed } }] } : {}),
    },
    order: [['createdAt', 'DESC']],
    limit: 25,
  });
  await interaction.respond(keys.map((key) => ({ name: `${key.name} (${key.prefix}…)`.slice(0, 100), value: key.id })));
}
