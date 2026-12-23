import { MessageFlags } from 'discord.js';
import { v4 as uuidv4 } from 'uuid';
import { getMedal } from '../../lib/config';
import { CHANNELS } from '../../lib/constants';
import { Medal, UserData } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';
import { recordEvent } from '../../lib/events';

//--award-medal.js

export async function awardMedal(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const playerProfile = interaction.options.getUser('user', true);
  const rawmedalstring = interaction.options.getString('medal', true);
  const medal = rawmedalstring.split(';');
  const keyIdGenerated = uuidv4();
  // Parity note: `medal` is the whole ["type", "id"] pair here, so this matches a medal column equal to either part.
  const db = await Medal.findOne({ where: { userId: playerProfile.id, medal: medal } });
  if (!db) {
    const entry = await UserData.findOne({ where: { userId: playerProfile.id } });
    if (entry) {
      //
      await Medal.create({ uuid: keyIdGenerated, userId: playerProfile.id, medal: medal[1], type: medal[0] }).catch(() => {
        console.log(`Error creating medal entry`);
      });
      await UserData.update(
        {
          tokens: entry.tokens + getMedal(medal[0], medal[1]).tokens,
          totaltokens: entry.totaltokens + getMedal(medal[0], medal[1]).tokens,
        },
        { where: { userId: entry.userId } },
      ); //.catch(() => {console.log(`Error updating token amount`)});
      await recordEvent('medal_awarded', {
        actorId: interaction.user.id,
        subjectId: playerProfile.id,
        amount: getMedal(medal[0], medal[1]).tokens,
        refId: keyIdGenerated,
        meta: { medal: medal[1], type: medal[0], auto: false },
      });
      //
      const transactionEmbed = elEmbed()
        .setTitle(`Medal Awarded`)
        .setDescription(`Action performed by <@${interaction.user.id}>`)
        .setThumbnail(`https://cdn.discordapp.com/avatars/${playerProfile.id}/${playerProfile.avatar}.png?size=128`)
        .addFields({ name: `Medal`, value: `${getMedal(medal[0], medal[1]).name}`, inline: true })
        .setTimestamp();

      await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, { embeds: [transactionEmbed] }); // E&L Token Transactions Channel ID (1274037246663725126)
      await interaction.editReply(`Award Logged`);
    } else {
      await interaction.editReply(`User does not exist in the database`);
    }
  } else {
    await interaction.editReply(`User already has that medal!`);
  }
}
