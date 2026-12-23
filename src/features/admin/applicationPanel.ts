import { ChannelType, MessageFlags } from 'discord.js';
import { applicationPanelMessage } from '../../lib/panels/applicationPanel';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';

/** /admin application-panel: posts the application panel, by default in the current channel. */
export async function postApplicationPanel(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channel = interaction.options.getChannel('channel', false, [ChannelType.GuildText]);
  const message = await sendToChannel(interaction.guild, channel?.id ?? interaction.channelId, applicationPanelMessage());
  await interaction.editReply(`Posted the application panel: ${message.url}`);
}
