import { MessageFlags } from 'discord.js';
import { UserData } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';

//--EOTM

export async function eotmReset(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await UserData.update(
      { totaljobs: 0 }, // Reset the eotm field to 0
      { where: {} }, // Update all records in the database
    );
    await interaction.editReply('Engineer of the Month leaderboard has been reset successfully.');
  } catch (error) {
    console.error('Error resetting Engineer of the Month leaderboard:', error);
    await interaction.editReply('An error occurred while resetting the Engineer of the Month leaderboard.');
  }
}
