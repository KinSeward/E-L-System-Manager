import { MessageFlags } from 'discord.js';
import { CHANNELS } from '../../lib/constants';
import { UserData } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';
import { deleteServiceLink, getVerifyConfig } from '../../lib/verifyService';

//--clearUser

export async function clearUser(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const playerProfile = interaction.options.getUser('user', true);
  const db = await UserData.findOne({ where: { userId: playerProfile.id } });
  if (!db) return interaction.editReply(`User not found in the database.`);
  // Also remove their Roblox link in Callisto Verify, or it would be copied back the next time they press Verify.
  let unlinkNote = '';
  if (db.robloxId && getVerifyConfig()) {
    try {
      await deleteServiceLink(playerProfile.id);
    } catch (err) {
      console.error(`Failed to remove the Callisto Verify link for ${playerProfile.id}: ${err}`);
      unlinkNote = ` Their Roblox link could not be removed from Callisto Verify; they can unlink at verify.callistoinnovations.com.`;
    }
  }
  await db.destroy(); // Delete the user from the database
  const clearEmbed = elEmbed()
    .setTitle(`Database Entry Deleted: ${playerProfile.displayName}`)
    .setDescription(`Action performed by <@${interaction.user.id}>`)
    .setTimestamp();

  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, { embeds: [clearEmbed] });
  await interaction.editReply(`Entry deleted.${unlinkNote}`);
}
