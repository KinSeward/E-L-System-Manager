import { MessageFlags } from 'discord.js';
import { CHANNELS } from '../../lib/constants';
import { UserData } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';

//--clearUser

export async function clearUser(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const playerProfile = interaction.options.getUser('user', true);
  const db = await UserData.findOne({ where: { userId: playerProfile.id } });
  if (!db) return interaction.editReply(`User not found in the database.`);
  await db.destroy(); // Delete the user from the database
  const clearEmbed = elEmbed()
    .setTitle(`Database Entry Deleted: ${playerProfile.displayName}`)
    .setDescription(`Action performed by <@${interaction.user.id}>`)
    .setTimestamp();

  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, { embeds: [clearEmbed] });
  await interaction.editReply(`Entry deleted.`);
}
