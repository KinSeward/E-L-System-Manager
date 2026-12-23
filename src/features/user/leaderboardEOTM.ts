import { EmbedBuilder } from 'discord.js';
import { UserData } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';

//--leaderboard

export async function leaderboardEOTM(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const leaderboard: string[] = [];
  const db = await UserData.findAll({ order: [['totaljobs', 'DESC']], limit: 10 });
  let iter = 1;
  db.forEach((user) => {
    if (user) {
      leaderboard.push(`${iter}. <@${user.userId}>: ${user.totaljobs} jobs completed`);
      iter = iter + 1;
    }
  });
  const leaderboardText = leaderboard.toString().replace(/\,/g, '\n');
  const leaderboardEmbed = elEmbed()
    .setTitle(`Top EOTM Candidates`)
    .addFields({ name: `Leaderboard`, value: `${leaderboardText}`, inline: false })
    .setTimestamp();
  await interaction.editReply({ embeds: [leaderboardEmbed] });
}
