import { ChannelType, MessageFlags } from 'discord.js';
import { CHANNELS } from '../../lib/constants';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { verifyPanelMessage } from '../../lib/panels/verifyPanel';

/** /admin verify-panel: posts the Verify / Update panel, by default in the verification channel. */
export async function postVerifyPanel(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channel = interaction.options.getChannel('channel', false, [ChannelType.GuildText]);
  const message = await sendToChannel(interaction.guild, channel?.id ?? CHANNELS.VERIFICATION, verifyPanelMessage());
  await interaction.editReply(`Posted the verification panel: ${message.url}`);
}
