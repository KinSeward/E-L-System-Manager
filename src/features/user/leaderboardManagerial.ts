import { EmbedBuilder } from 'discord.js';
import { Managerial } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';

//--MANAGERIAL LEADERBOARD--//

export async function leaderboardManagerial(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const leaderboard: string[] = [];
  const db = await Managerial.findAll({ order: [['count', 'DESC']] });
  let iter = 1;
  db.forEach((user) => {
    if (user) {
      leaderboard.push(`${iter}. <@${user.userId}>: ${user.count} logs`);
      iter = iter + 1;
    }
  });
  const leaderboardText = leaderboard.toString().replace(/\,/g, '\n');
  const leaderboardEmbed = elEmbed()
    .setTitle(`Supervisory Leaderboard`)
    .addFields({ name: `Leaderboard`, value: `${leaderboardText}`, inline: false })
    .setTimestamp();
  await interaction.editReply({ embeds: [leaderboardEmbed] });
}
