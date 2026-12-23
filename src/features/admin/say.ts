import { ChannelType, MessageFlags } from 'discord.js';
import { type GuildCommandInteraction } from '../../lib/discord';

export async function say(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const text = interaction.options.getString('text');
  const channel = interaction.options.getChannel('channel', false, [ChannelType.GuildText]) ?? interaction.channel;
  if (!channel) throw new Error(`Channel ${interaction.channelId} is not cached`);
  const replyId = interaction.options.getString('reply-id') || null;
  if (replyId) {
    const replyMessage = await channel.messages.fetch(replyId).catch(() => {
      console.log(`Bot timed out`);
    });
    if (replyMessage) {
      channel.send({ content: text ?? undefined, reply: { messageReference: replyMessage.id } }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
  } else {
    channel.send(text ?? '').catch(() => {
      console.log(`Bot timed out`);
    });
  }
  await interaction.editReply(`Sent your message in ${channel}`);
}
