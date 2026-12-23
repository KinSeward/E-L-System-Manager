import { EmbedBuilder, MessageFlags } from 'discord.js';
import { GROUP_ICON_URL } from '../../lib/constants';
import { adjustCasino, adjustTokens } from '../../lib/balances';
import { sequelize } from '../../lib/database/connections';
import { CasinoAccount, Croupier, UserData } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { recordEvent } from '../../lib/events';

/** Exchange rate between tokens and casino credits. */
const CREDITS_PER_TOKEN = 5;

//--Blackjack Command--//

export async function account(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const playerProfile = interaction.user;
  const hasprofile = await UserData.findOne({ where: { userId: playerProfile.id } });
  if (hasprofile !== null) {
    const subcommand = interaction.options.getSubcommand();
    //
    if (subcommand === `stats`) {
      await interaction.editReply({ content: `<a:loading:1361778653788110979> Processing...` });
      //
      const name = interaction.member.nickname || interaction.member.displayName;
      const [db, created] = await CasinoAccount.findOrCreate({ where: { userId: playerProfile.id } });
      const [croupier, createdd] = await Croupier.findOrCreate({ where: { croupierId: 'BLACKJACK_CROUPIER' } });
      const croupier_balance = Math.floor(croupier.communityPot / 5); // Get the croupier balance, default to 0 if not set
      //
      const statsEmbed = new EmbedBuilder()
        .setColor('#1a8348')
        .setTitle(`User Stats: ${name}`)
        .setThumbnail(`https://cdn.discordapp.com/avatars/${playerProfile.id}/${playerProfile.avatar}.png?size=128`)
        .addFields(
          { name: `Total Staked:`, value: `${Math.floor(db.totalStaked / 5)}`, inline: true },
          { name: `Total Won:`, value: `${Math.floor(db.totalWon / 5)}`, inline: true },
          { name: `Total Lost:`, value: `${Math.floor(db.totalLost / 5)}`, inline: true },
        )
        .setFooter({ text: `E&L | Casino - Steel Hearts, Work Never Ends`, iconURL: GROUP_ICON_URL })
        .setTimestamp();
      //
      const stakedleaderboard: string[] = [];
      const alldb = await CasinoAccount.findAll({ order: [['totalStaked', 'DESC']], limit: 10 });
      let iter = 1;
      alldb.forEach((user) => {
        if (user) {
          stakedleaderboard.push(`${iter}. <@${user.userId}>: ${Math.floor(user.totalStaked / 5)} Tokens`);
          iter = iter + 1;
        }
      });
      const stakedleaderboardText = stakedleaderboard.toString().replace(/\,/g, '\n');
      //
      const wonleaderboard: string[] = [];
      const allwdb = await CasinoAccount.findAll({ order: [['balance', 'DESC']], limit: 10 });
      iter = 1;
      allwdb.forEach((user) => {
        if (user) {
          wonleaderboard.push(`${iter}. <@${user.userId}>: ${Math.floor(user.balance / 5)} Tokens`);
          iter = iter + 1;
        }
      });
      const wonleaderboardText = wonleaderboard.toString().replace(/\,/g, '\n');
      //
      const lostleaderboard: string[] = [];
      const allldb = await CasinoAccount.findAll({ order: [['balance', 'ASC']], limit: 10 });
      iter = 1;
      allldb.forEach((user) => {
        if (user) {
          lostleaderboard.push(`${iter}. <@${user.userId}>: ${Math.floor(user.balance / 5)} Tokens`);
          iter = iter + 1;
        }
      });
      const lostleaderboardText = lostleaderboard.toString().replace(/\,/g, '\n');
      //
      const leaderboardEmbed = new EmbedBuilder()
        .setColor('#1a8348')
        .setTitle(`Casino Leaderboards`)
        .addFields(
          { name: `Casino Bank Balance`, value: `${croupier_balance} Tokens`, inline: false },
          { name: `Most Staked`, value: `${stakedleaderboardText}`, inline: true },
          { name: `Highest Winners`, value: `${wonleaderboardText}`, inline: true },
          { name: `Highest Losers`, value: `${lostleaderboardText}`, inline: false },
        );
      await interaction.editReply({ content: ``, embeds: [statsEmbed, leaderboardEmbed] });
    } else if (subcommand === `check-balance`) {
      await interaction.editReply({ content: `<a:loading:1361778653788110979> Processing...` });
      //
      const playerProfile = interaction.user;
      const [db, created] = await CasinoAccount.findOrCreate({ where: { userId: playerProfile.id } });
      //
      if (db.credit === 0) {
        return interaction.editReply({ content: `You have no Casino Credits in your account!` });
      } else {
        return interaction.editReply({ content: `You have ${db.credit} Casino Credits in your account!` });
      }
    } else if (subcommand === `withdraw-credit`) {
      await interaction.editReply({ content: `<a:loading:1361778653788110979> Processing...` });
      //
      const playerProfile = interaction.user;
      let amount = await interaction.options.getInteger('amount', true);
      //
      if (amount <= 0) {
        await interaction.deleteReply().catch(() => {
          console.log(`Bot timed out`);
        });
        return interaction.followUp({ content: `You can't withdraw a negative amount!`, flags: MessageFlags.Ephemeral }).catch(() => {
          console.log(`Bot timed out`);
        });
      }
      // 5 credits make 1 token; any other amount would lose the remainder.
      if (amount % CREDITS_PER_TOKEN !== 0) {
        await interaction.deleteReply().catch(() => {
          console.log(`Bot timed out`);
        });
        return interaction
          .followUp({ content: `You can only withdraw Casino Credits in multiples of ${CREDITS_PER_TOKEN}.`, flags: MessageFlags.Ephemeral })
          .catch(() => {
            console.log(`Bot timed out`);
          });
      }
      // Both balances change in one transaction, each with its row locked, so the credits can't be spent twice.
      const withdrawn = await sequelize.transaction(async (transaction) => {
        const credit = await adjustCasino(playerProfile.id, { credit: -amount }, transaction);
        if (!credit.ok) return false;
        await adjustTokens(playerProfile.id, amount / CREDITS_PER_TOKEN, {}, transaction);
        await recordEvent(
          'tokens_awarded',
          {
            actorId: playerProfile.id,
            subjectId: playerProfile.id,
            amount: amount / CREDITS_PER_TOKEN,
            meta: { source: 'casino_withdraw', credits: amount },
          },
          transaction,
        );
        return true;
      });
      if (!withdrawn) {
        await interaction.deleteReply().catch(() => {
          console.log(`Bot timed out`);
        });
        return interaction
          .followUp({ content: `You don't have enough Casino Credits to withdraw this amount!`, flags: MessageFlags.Ephemeral })
          .catch(() => {
            console.log(`Bot timed out`);
          });
      }
      //
      return interaction
        .editReply({ content: `You have successfully withdrawn ${Math.floor(amount / 5)} Tokens into your account!` })
        .catch(() => {
          console.log(`Bot timed out`);
        });
    } else if (subcommand === `deposit-credit`) {
      await interaction.editReply({ content: `<a:loading:1361778653788110979> Processing...` });
      //
      const playerProfile = interaction.user;
      let amount = await interaction.options.getInteger('amount', true);
      //
      if (amount <= 0) {
        await interaction.deleteReply().catch(() => {
          console.log(`Bot timed out`);
        });
        return interaction.followUp({ content: `You can't deposit a negative amount!`, flags: MessageFlags.Ephemeral }).catch(() => {
          console.log(`Bot timed out`);
        });
      }
      const deposited = await sequelize.transaction(async (transaction) => {
        const tokens = await adjustTokens(playerProfile.id, -amount, {}, transaction);
        if (!tokens.ok) return false;
        await adjustCasino(playerProfile.id, { credit: amount * CREDITS_PER_TOKEN }, transaction);
        await recordEvent(
          'tokens_spent',
          {
            actorId: playerProfile.id,
            subjectId: playerProfile.id,
            amount,
            meta: { item: 'casino_deposit', credits: amount * CREDITS_PER_TOKEN },
          },
          transaction,
        );
        return true;
      });
      if (!deposited) {
        await interaction.deleteReply().catch(() => {
          console.log(`Bot timed out`);
        });
        return interaction
          .followUp({ content: `You don't have enough tokens to deposit this amount!`, flags: MessageFlags.Ephemeral })
          .catch(() => {
            console.log(`Bot timed out`);
          });
      }
      //
      return interaction
        .editReply({ content: `You have successfully deposited ${Math.floor(amount * 5)} Casino Credits into your account!` })
        .catch(() => {
          console.log(`Bot timed out`);
        });
    }
  } else {
    return interaction.editReply(`You are not verified.`);
  }
}
