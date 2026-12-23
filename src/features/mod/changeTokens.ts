import { MessageFlags } from 'discord.js';
import { CHANNELS } from '../../lib/constants';
import { adjustTokens } from '../../lib/balances';
import { sequelize } from '../../lib/database/connections';
import { dmUser } from '../../lib/discord';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { elEmbed } from '../../lib/embeds';
import { recordEvent } from '../../lib/events';

//--changeTokens

export async function changeTokens(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const playerProfile = interaction.options.getUser('user', true);
  const amount = interaction.options.getInteger('amount', true);
  const reason = interaction.options.getString('reason', true);
  // Total tokens change too unless change-total is explicitly false.
  const changeTotal = interaction.options.getBoolean('change-total') !== false;
  // Locked read-and-write, so a log approval or purchase landing at the same moment is not overwritten.
  const change = await sequelize.transaction(async (transaction) => {
    const result = await adjustTokens(playerProfile.id, amount, { mode: 'clamp', changeTotal }, transaction);
    // The balance change after clamping to 0..1,000,000, not the amount typed.
    await recordEvent(
      'tokens_adjusted',
      {
        actorId: interaction.user.id,
        subjectId: playerProfile.id,
        amount: result.applied,
        meta: { requested: amount, changeTotal, reason },
      },
      transaction,
    );
    return result;
  });
  const newTokens = change.after;
  const transactionEmbed = elEmbed()
    .setTitle(`Token Transaction`)
    .setDescription(`Action performed by <@${interaction.user.id}>`)
    .setThumbnail(`https://cdn.discordapp.com/avatars/${playerProfile.id}/${playerProfile.avatar}.png?size=128`)
    .addFields(
      { name: `Change`, value: `${interaction.options.getInteger('amount', true)}`, inline: true },
      { name: `New Balance`, value: `${newTokens}`, inline: true },
      { name: `Reason`, value: `${reason}`, inline: true },
    )
    .setTimestamp();

  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
    content: `Token Transaction on <@${playerProfile.id}> by <@${interaction.user.id}>`,
    embeds: [transactionEmbed],
  }); // E&L Token Transactions Channel ID (1274037246663725126)
  await interaction.editReply(`Transaction Logged`);

  await dmUser(
    interaction.client,
    playerProfile.id,
    `<@${interaction.user.id}> changed your token balance by *${interaction.options.getInteger('amount', true)} tokens* for the reason: ${reason}`,
  );
}
