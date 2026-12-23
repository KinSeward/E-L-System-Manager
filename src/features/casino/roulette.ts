import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, EmbedBuilder, MessageFlags } from 'discord.js';
import type { ButtonInteraction } from 'discord.js';
import { CHIPS_ICON_URL, OWNER_USER_ID, ROLES } from '../../lib/constants';
import { adjustCasino } from '../../lib/balances';
import { CasinoAccount } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { recordCasinoRound } from '../../lib/events';

//--Blackjack Command--//
//
const finalEmojis: Record<string, string> = {
  Green: ':r_green:1400993103728607293',
  Red: ':r_red:1400993136964010026',
  Black: ':r_black:1400993119079759963',
};

export async function roulette(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const subcommand = interaction.options.getSubcommand();
  //
  if (subcommand === `get-game-rules`) {
    const rulesEmbed = new EmbedBuilder().setColor('#1a8348').setTitle(`ROULETTE GAME RULES`).addFields(
      { name: `Objective`, value: `The goal of Roulette is to correctly guess what colour the ball will land on.` },
      {
        name: `Gameplay`,
        value: `You choose Red, Black, or Green and then the ball is spun. If the ball lands on the colour you picked, you win.`,
      },
      {
        name: `Odds`,
        value: `There are 38 different tiles the ball can land on, 18 red, 18 black, and 2 green. This makes the odds for each colour the following: Red - 47.37%, Black - 47.37%, Green - 5.26%`,
      },
      {
        name: `Winning`,
        value: `Therefore, if you bet on red/black and it lands on the colour you bet on, your winnings would be 1:1. If you bet on green and won, your winnings would be 17:1 (betting on both greens)`,
      },
    );
    await interaction.editReply({ embeds: [rulesEmbed] });
  } else if (subcommand === `play`) {
    await interaction.editReply({ content: `<a:loading:1361778653788110979> Setting up game...` });
    //
    const playerProfile = interaction.user;
    const [db, created] = await CasinoAccount.findOrCreate({ where: { userId: playerProfile.id } });
    let bet = await interaction.options.getInteger('bet', true);
    if (db.credit < bet) {
      return (
        interaction.deleteReply().catch(() => {
          console.log(`Bot timed out`);
        }),
        interaction
          .followUp({ content: `You don't have enough Casino Credits to stake this bet!`, flags: MessageFlags.Ephemeral })
          .catch(() => {
            console.log(`Bot timed out`);
          })
      );
    }
    // Bet Validation
    if (interaction.user.id !== OWNER_USER_ID) {
      if (bet % 5 !== 0 || bet <= 0) {
        return interaction.editReply({ content: `The casino only accepts bets in increments of 5!` }).catch(() => {
          console.log(`Bot timed out`);
        });
      } else if (bet > 250) {
        if (interaction.member.roles.cache.some((role) => role.id === ROLES.HIGH_STAKES)) {
          if (bet > 1000) {
            // HIGH STAKES ROLE 1381608811281776740
            return interaction.editReply({ content: `The maximum bet for high stakes is 1000 Casino Credits!` }).catch(() => {
              console.log(`Bot timed out`);
            });
          }
        } else {
          return interaction.editReply({ content: `The maximum bet is 250 Casino Credits!` }).catch(() => {
            console.log(`Bot timed out`);
          });
        }
      }
    }
    // Take the bet with the row locked; a withdrawal or another game since the check above can make it fail.
    const stake = await adjustCasino(playerProfile.id, { credit: -bet, staked: bet });
    if (!stake.ok) {
      return interaction.editReply({ content: `You don't have enough Casino Credits to stake this bet!` }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
    db.credit = stake.after;
    await interaction.editReply({ content: `||<a:loading:1361778653788110979> Establishing game...` }).catch(() => {
      console.log(`Bot timed out`);
    });
    // ROULETTE GAME - ESTABLISH BUTTONS
    const redbutton = new ButtonBuilder().setCustomId(`red`).setLabel(`Red | 47.37%`).setStyle(ButtonStyle.Danger);
    const blackbutton = new ButtonBuilder().setCustomId(`black`).setLabel(`Black | 47.37%`).setStyle(ButtonStyle.Secondary);
    const greenbutton = new ButtonBuilder().setCustomId(`green`).setLabel(`Green | 5.26%`).setStyle(ButtonStyle.Success);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(redbutton, blackbutton, greenbutton);
    // ROULETTE GAME - ESTABLISH WINNING COLOUR
    const colours = [
      'Green',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Green',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
      'Red',
      'Black',
    ];
    const randomColour = colours[Math.floor(Math.random() * colours.length)];
    let playerBet = '';
    // ROULETTE GAME - ESTABLISH STARTER EMBED
    const starterEmbed = new EmbedBuilder().setColor('#1a8348').setTitle(`ROULETTE TABLE | Bet: ${bet}`).setDescription(`
              ## PICK YOUR COLOURED BET
          `);
    let initialmessgae = await interaction
      .editReply({ content: `<@${interaction.user.id}>`, embeds: [starterEmbed], components: [row] })
      .catch(() => {
        console.log(`Bot timed out`);
      });
    const filter = (i: ButtonInteraction<'cached'>) => i.member.roles.cache.some((role) => role.id === ROLES.EL); //  E&L Role ID (1213878454865502258)
    // ROULETTE GAME - WAIT FOR PLAYER TO PICK COLOUR
    if (initialmessgae) {
      let PlayerPicking = true;
      const collector = initialmessgae.createMessageComponentCollector({
        componentType: ComponentType.Button,
        filter,
        time: 60000, // 1 minute to make a decision
      });
      collector.on('collect', async (i) => {
        if (i.user.id !== interaction.user.id) {
          return i.reply({ content: `This is not your game!`, flags: MessageFlags.Ephemeral }).catch(() => {
            console.log(`Bot timed out`);
          });
        }
        if (i.customId === `red`) {
          playerBet = 'Red';
          collector.stop('picked');
        } else if (i.customId === `black`) {
          playerBet = 'Black';
          collector.stop('picked');
        } else if (i.customId === `green`) {
          playerBet = 'Green';
          collector.stop('picked');
        }
      });
      collector.on('end', async (collected, reason) => {
        if (reason !== 'picked') {
          await interaction
            .editReply({ content: `You didn't pick in time, automatically chose Red!`, embeds: [], components: [] })
            .catch(() => {
              console.log(`Bot timed out`);
            });
          playerBet = 'Red'; // Default to Red if no choice made
        }
        PlayerPicking = false;
      });
      while (PlayerPicking) {
        await new Promise((resolve) => setTimeout(resolve, 200)); // Wait for player to finish their turn
      }
      await interaction
        .editReply({
          content: `||<a:loading:1361778653788110979> Spinning the ball...`,
          embeds: [],
          components: [],
        })
        .catch(() => {
          console.log(`Bot timed out`);
        });
      // ROULETTE GAME - PLAY OUT GAME
      const gameEmbed = new EmbedBuilder()
        .setColor('#1a8348')
        .setTitle(`ROULETTE TABLE | Bet: ${bet}`)
        .setDescription(
          `
## <a:r_one:1400987248727687188> <a:r_two:1400987227714093217> <a:r_three:1400987212673192078> <a:r_four:1400987196931965048> <a:r_five:1400987168242929738> <a:r_six:1400987138480148621> <a:r_seven:1400987110806130718> <a:r_eight:1400987088140111892> <a:r_nine:1400987063377203233>
\nYou bet on: ${playerBet}
\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
        )
        .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
      interaction.editReply({ content: `<@${interaction.user.id}>`, embeds: [gameEmbed] }).catch(() => {
        console.log(`Bot timed out`);
      });
      // ROULETTE GAME - WAIT FOR SPIN TO FINISH
      const gameTimeout = new Promise<void>((resolve) => {
        setTimeout(() => {
          resolve();
        }, 5000);
      });
      // Awaited (not .then) so a failed settlement reaches the command's error handler instead of being unhandled.
      await gameTimeout;
      {
        // ROULETTE GAME - CALCULATE WINNER
        // Settle as changes to the current row, not by saving the copy read before the spin, which a withdrawal or
        // another game may have changed since.
        if (playerBet === randomColour) {
          // 17:1 payout for green, 1:1 for red or black (the stake comes back with the winnings).
          const multi = randomColour === 'Green' ? 17 : 2;
          db.credit = (await adjustCasino(playerProfile.id, { credit: bet * multi, won: bet, pot: -bet })).after;
          void recordCasinoRound(interaction.user.id, 'roulette', bet, bet * multi, { colour: randomColour });
          //
          await interaction.editReply({ content: `You won on ${randomColour}! You won ${bet * multi} Casino Credits.` }).catch(() => {
            console.log(`Bot timed out`);
          });
        } else {
          db.credit = (await adjustCasino(playerProfile.id, { lost: bet, pot: bet })).after;
          void recordCasinoRound(interaction.user.id, 'roulette', bet, 0, { colour: randomColour });
          await interaction.editReply({ content: `You lost to ${randomColour}! You lost your bet of ${bet} Casino Credits.` }).catch(() => {
            console.log(`Bot timed out`);
          });
        }
        const resultEmbed = new EmbedBuilder()
          .setColor('#1a8348')
          .setTitle(`ROULETTE TABLE | Bet: ${bet}`)
          .setDescription(
            `
## <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> <${finalEmojis[randomColour]}> 
\n You bet on: ${playerBet}
\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
          )
          .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
        //
        await interaction.editReply({ embeds: [resultEmbed] }).catch(() => {
          console.log(`Bot timed out`);
        });
      }
    } else {
      // The table could not be shown, so the round never started: give the bet back.
      await adjustCasino(playerProfile.id, { credit: bet, staked: -bet });
    }
  }
}
