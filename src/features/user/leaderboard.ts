import { EmbedBuilder } from 'discord.js';
import { UserData } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';

//--leaderboard

export async function leaderboard(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const leaderboard: string[] = [];
  const db = await UserData.findAll({ order: [['tokens', 'DESC']], limit: 10 });
  let iter = 1;
  db.forEach((user) => {
    if (user) {
      leaderboard.push(`${iter}. <@${user.userId}>: ${user.tokens} Tokens`);
      iter = iter + 1;
    }
  });
  const leaderboardText = leaderboard.toString().replace(/\,/g, '\n');
  const leaderboardEmbed = elEmbed()
    .setTitle(`Top 10 Technicians`)
    .addFields({ name: `Leaderboard`, value: `${leaderboardText}`, inline: false })
    .setTimestamp();
  await interaction.editReply({ embeds: [leaderboardEmbed] });
}
