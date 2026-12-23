import { Managerial } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';

//--RESET MANAGERIAL TOKENS--//

export async function resetManagerialTokens(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  await Managerial.truncate();
  // Parity note: the JavaScript version passed `Flags` (capital F), which discord.js ignores, so this reply is public.
  await interaction.editReply(`Managerial tokens have been reset.`);
}
