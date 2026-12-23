import { EmbedBuilder } from 'discord.js';
import { getMedal } from '../../lib/config';
import { Medal, UserData } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { getRobloxUser } from '../../lib/roblox';
import { elEmbed } from '../../lib/embeds';

//--showProfile

export async function showProfile(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const playerProfile = interaction.options.getUser('user') || interaction.user;
  const [db, created] = await UserData.findOrCreate({ where: { userId: playerProfile.id } });
  if (!(db.robloxId === null)) {
    const nickname = (await getRobloxUser(db.robloxId)).name;
    const profileEmbed = elEmbed()
      .setTitle(`User Profile: ${nickname}`)
      .setThumbnail(`https://cdn.discordapp.com/avatars/${playerProfile.id}/${playerProfile.avatar}.png?size=128`)
      .addFields(
        { name: `Currently Held Tokens`, value: `${db.tokens}`, inline: true },
        { name: `Total Earnt Tokens`, value: `${db.totaltokens}`, inline: true },
      )
      .setTimestamp();
    const medalsearch = await Medal.findOne({ where: { userId: playerProfile.id } });
    if (medalsearch) {
      const medals = await Medal.findAll({ where: { userId: playerProfile.id } });
      if (medals) {
        const medalboard: string[] = [];
        const achievementboard: string[] = [];
        for (const medal of medals) {
          if (medal.type === 'manualmedals') {
            medalboard.push(`${getMedal(medal.type, medal.medal).emoji}<@&${getMedal(medal.type, medal.medal).roleid}>`);
          } else {
            achievementboard.push(`${getMedal(medal.type, medal.medal).emoji}<@&${getMedal(medal.type, medal.medal).roleid}>`);
          }
        }
        if (medalboard.length > 0) {
          const medalboardText = medalboard.toString().replace(/\,/g, '\n');
          profileEmbed.addFields({ name: `Medals:`, value: `${medalboardText}`, inline: false });
        }
        if (achievementboard.length > 0) {
          achievementboard.sort();
          if (achievementboard.length > 15) {
            const one = achievementboard.slice(0, 15).toString().replace(/\,/g, '\n');
            const two = achievementboard.slice(15).toString().replace(/\,/g, '\n');
            profileEmbed.addFields({ name: `Achievements:`, value: `${one}`, inline: false }, { name: ``, value: `${two}`, inline: false });
          } else {
            const one = achievementboard.toString().replace(/\,/g, '\n');
            profileEmbed.addFields({ name: `Achievements:`, value: `${one}`, inline: false });
          }
        }
      }
    }

    await interaction.editReply({ embeds: [profileEmbed] });
  } else {
    await interaction.editReply(`You haven't verified your account yet!`);
  }
}
