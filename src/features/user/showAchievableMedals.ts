import { EmbedBuilder } from 'discord.js';
import { medaljson } from '../../lib/config';
import { JobTracker, Medal, UserData } from '../../lib/database/models';
import type { JobCounter } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';

//--show medals

export async function showAchievableMedals(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  try {
    const [db] = await JobTracker.findOrCreate({ where: { userId: interaction.user.id } });
    //
    const medalboard: string[] = [`**Achievements:**`];
    let iter = 1;
    for (const [key, type] of Object.entries(medaljson)) {
      if (type === medaljson.manualmedals) {
        medalboard.push(`**Medals:**`);
      } // Skip manual medals
      for (const [key, medal] of Object.entries(type)) {
        if (medal) {
          const medaldb = await Medal.findOne({ where: { userId: interaction.user.id, medal: medal[0].id } });
          if (medaldb) {
            medalboard.push(`${iter}. ${medal[0].emoji}<@&${medal[0].roleid}>  [ACHIEVED 🎉]`);
          } else {
            if (medal[0].autoearn !== null) {
              if (medal[0].autoearnjob === 'seniority') {
                const maindb = await UserData.findOne({ where: { userId: interaction.user.id } });
                if (!maindb) throw new Error(`No profile row for ${interaction.user.id}`);
                //
                const ca = maindb.createdAt.toString();
                const created = Math.floor(new Date(ca).getTime() / 1000 / 86400);
                const now = Math.floor(new Date().getTime() / 1000 / 86400);
                //
                const jobspercent = Math.floor(((now - created) / (medal[0].autoearnjobamnt / 86400)) * 100); // 2,592,000 - 30 days
                medalboard.push(
                  `${iter}. ${medal[0].emoji}<@&${medal[0].roleid}> | Progress Towards: ${jobspercent}% (${now - created}/${Math.floor(medal[0].autoearnjobamnt / 86400)} ${medal[0].jobprefix})`,
                ); // Divide by 86400 to get days
              } else {
                const jobsdone = db[medal[0].autoearnjob as JobCounter];
                const jobspercent = Math.floor((jobsdone / medal[0].autoearnjobamnt) * 100);
                medalboard.push(
                  `${iter}. ${medal[0].emoji}<@&${medal[0].roleid}> | Progress Towards: ${jobspercent}% (${jobsdone}/${medal[0].autoearnjobamnt} ${medal[0].jobprefix})`,
                );
              }
            } else {
              medalboard.push(`${iter}. ${medal[0].emoji}<@&${medal[0].roleid}>`);
            }
          }
          iter = iter + 1;
        }
      }
      medalboard.push(``);
    }
    const medalboardText = medalboard.toString().replace(/\,/g, '\n');
    const medalboardEmbed = elEmbed().setTitle(`Engineering & Logistics | Medals`).setDescription(medalboardText).setTimestamp();
    await interaction.editReply({ embeds: [medalboardEmbed] });
  } catch (error) {
    console.error('Failed to load achievable medals', error);
    await interaction.editReply({ content: 'Could not load medals right now. Please try again later.', embeds: [] });
  }
}
