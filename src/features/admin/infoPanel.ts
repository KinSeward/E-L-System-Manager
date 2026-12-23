import { ChannelType, DiscordAPIError, MessageFlags, RESTJSONErrorCodes } from 'discord.js';
import type { GuildTextBasedChannel, Message } from 'discord.js';
import { PanelMessage } from '../../lib/database/models';
import type { GuildCommandInteraction } from '../../lib/discord';
import { INFO_PANELS, renderPanel, type InfoPanel } from '../../lib/panels/infoPanels';
import type { PackedMessage } from '../../lib/panels/infoPanels/pack';

// /admin panel-post and /admin panel-update. Every posted message is saved as a PanelMessage row as soon as it is sent,
// so a run that fails halfway can always be finished with /admin panel-update in that channel.

const REPLY_LIMIT = 2000;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isUnknownMessage(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
}

async function reply(interaction: GuildCommandInteraction, lines: string[]) {
  let content = lines.join('\n');
  if (content.length > REPLY_LIMIT) content = `${content.slice(0, REPLY_LIMIT - 20)}\n…(truncated)`;
  await interaction.editReply(content);
}

/** Renders a panel, turning a packing error (block too big for a message) into a report line. */
function tryRender(panel: InfoPanel, lines: string[]): PackedMessage[] | null {
  try {
    return renderPanel(panel);
  } catch (error) {
    lines.push(`❌ **${panel.label}** could not be built: ${describeError(error)}`);
    return null;
  }
}

async function post(channel: GuildTextBasedChannel, panel: InfoPanel, position: number, message: PackedMessage): Promise<Message> {
  const sent = await channel.send(message.payload);
  await PanelMessage.create({ panelId: panel.id, channelId: channel.id, position, messageId: sent.id });
  return sent;
}

/** /admin panel-post: posts a panel, by default in its own channel. */
export async function postInfoPanel(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const panel = INFO_PANELS.get(interaction.options.getString('panel', true));
  if (!panel) {
    await interaction.editReply('That panel does not exist.');
    return;
  }

  const option = interaction.options.getChannel('channel', false, [ChannelType.GuildText]);
  const channel = interaction.guild.channels.cache.get(option?.id ?? panel.defaultChannelId);
  if (!channel?.isTextBased() || !channel.isSendable()) {
    await interaction.editReply(`I can't post in <#${option?.id ?? panel.defaultChannelId}>.`);
    return;
  }

  const existing = await PanelMessage.count({ where: { panelId: panel.id, channelId: channel.id } });
  if (existing > 0) {
    await interaction.editReply(
      `**${panel.label}** is already posted in ${channel}. Run \`/admin panel-update\` in that channel to change it.`,
    );
    return;
  }

  const lines = [`**${panel.label}** in ${channel}:`];
  const messages = tryRender(panel, lines);
  if (!messages) return reply(interaction, lines);

  for (const [position, message] of messages.entries()) {
    try {
      const sent = await post(channel, panel, position, message);
      lines.push(`➕ Message ${position + 1}/${messages.length} posted: ${sent.url}`);
    } catch (error) {
      console.error(`Failed to post message ${position + 1} of panel ${panel.id}`, error);
      lines.push(
        `❌ Message ${position + 1}/${messages.length} failed: ${describeError(error)}`,
        `Stopped here so the messages stay in order. Fix the problem, then run \`/admin panel-update\` in ${channel} to post the rest.`,
      );
      break;
    }
  }
  await reply(interaction, lines);
}

/** Brings one panel's messages in this channel in line with its current content. */
async function updatePanel(channel: GuildTextBasedChannel, panel: InfoPanel, rows: PanelMessage[], lines: string[]) {
  lines.push(`**${panel.label}**`);
  const messages = tryRender(panel, lines);
  if (!messages) return;

  const byPosition = new Map(rows.map((row) => [row.position, row]));
  const count = Math.max(messages.length, ...rows.map((row) => row.position + 1));
  let postedExtra = false;

  for (let position = 0; position < count; position++) {
    const row = byPosition.get(position);
    const message = messages[position];
    const label = `Message ${position + 1}`;
    try {
      if (row && message) {
        const existing = await channel.messages.fetch(row.messageId);
        await existing.edit({ components: message.payload.components, files: message.payload.files, attachments: [] });
        lines.push(`✅ ${label} edited: ${existing.url}`);
      } else if (row) {
        await channel.messages.delete(row.messageId).catch((error) => {
          if (!isUnknownMessage(error)) throw error;
        });
        await row.destroy();
        lines.push(`🗑️ ${label} removed (the panel needs fewer messages now).`);
      } else if (message) {
        const sent = await post(channel, panel, position, message);
        postedExtra = true;
        lines.push(`➕ ${label} posted: ${sent.url}`);
      }
    } catch (error) {
      if (row && isUnknownMessage(error)) {
        await row.destroy().catch(() => {});
        lines.push(`⚠️ ${label} was deleted from the channel; run \`/admin panel-update\` again to repost it at the bottom.`);
        continue;
      }
      console.error(`Failed to update ${label} of panel ${panel.id} in ${channel.id}`, error);
      lines.push(`❌ ${label} failed: ${describeError(error)}`);
    }
  }
  if (postedExtra) lines.push('-# New messages appear at the bottom of the channel, after anything posted since the panel.');
}

/** /admin panel-update: re-renders every panel posted in a channel (default: this one) and edits its messages in place. */
export async function updateInfoPanels(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const option = interaction.options.getChannel('channel', false, [ChannelType.GuildText]);
  const channel = option ? interaction.guild.channels.cache.get(option.id) : interaction.channel;
  if (!channel?.isTextBased() || !channel.isSendable()) {
    await interaction.editReply(`I can't send messages in ${option ? `<#${option.id}>` : 'this channel'}.`);
    return;
  }

  const rows = await PanelMessage.findAll({ where: { channelId: channel.id }, order: [['position', 'ASC']] });
  if (rows.length === 0) {
    await interaction.editReply(`No bot panels in ${channel}. Post one with \`/admin panel-post\`.`);
    return;
  }

  const lines: string[] = [`Panels in ${channel}:`];
  const byPanel = new Map<string, PanelMessage[]>();
  for (const row of rows) byPanel.set(row.panelId, [...(byPanel.get(row.panelId) ?? []), row]);
  for (const [panelId, panelRows] of byPanel) {
    const panel = INFO_PANELS.get(panelId);
    if (!panel) {
      lines.push(`⚠️ Panel \`${panelId}\` is no longer defined in the bot; its ${panelRows.length} message(s) were left as they are.`);
      continue;
    }
    await updatePanel(channel, panel, panelRows, lines);
  }
  await reply(interaction, lines);
}
