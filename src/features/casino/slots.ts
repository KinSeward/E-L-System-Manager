import { EmbedBuilder, MessageFlags } from 'discord.js';
import { CHIPS_ICON_URL, OWNER_USER_ID, ROLES } from '../../lib/constants';
import { adjustCasino } from '../../lib/balances';
import { CasinoAccount } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { recordCasinoRound } from '../../lib/events';

//--Blackjack Command--//
//
const finalEmojis: Record<string, string> = {
  Hammer: ':trans_hammer:1402052057300467802',
  EL: ':trans_el:1402052070143426650',
  CE: ':trans_ce:1402052021560803490',
  Service: ':trans_service:1402052034231795823',
};
const symbols = [`Hammer`, `EL`, `CE`, `Service`]; // Defines symbols used in slots
const symbolWeights: Record<string, number> = {
  // Defines the weights for each symbol
  Hammer: 5,
  EL: 5,
  CE: 6,
  Service: 4,
};
const symbolPayouts: Record<string, Record<number, number>> = {
  // Defines the payouts for each symbol
  Hammer: { 3: 1.25, 4: 2.25, 5: 3.25 },
  EL: { 3: 1.75, 4: 2.75, 5: 3.5 },
  CE: { 3: 2.75, 4: 4.5, 5: 8.0 },
  Service: { 4: 9.0, 5: 27.0 },
};

export async function slots(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const subcommand = interaction.options.getSubcommand();
  //
  if (subcommand === `get-game-rules`) {
    const rulesEmbed = new EmbedBuilder()
      .setColor('#1a8348')
      .setTitle(`SLOTS GAME RULES`)
      .addFields(
        {
          name: `Gameplay`,
          value: `You place a bet and spin the wheel. Each spin displays 5 random symbols. You win by landing 3 or more matching symbols at any position in the reel.`,
        },
        {
          name: `Odds`,
          value: `There are 4 symbols: Hammer, EL, CE, and Service. More common symbols appear more frequently but have lower payouts, while rarer symbols are harder to land but can result in significantly higher rewards.`,
        },
        {
          name: `Payout`,
          value: `Payouts depend on the symbol and how many match in a row, shown below:
\`\`\`
╔══════════╦═════════════╦═════════════╦═════════════╗
║          ║  3 Matches  ║  4 Matches  ║  5 Matches  ║
╠══════════╬═════════════╬═════════════╬═════════════╣
║  Hammer  ║    1.25x    ║    2.25x    ║    3.25x    ║
╠══════════╬═════════════╬═════════════╬═════════════╣
║    EL    ║    1.75x    ║    2.75x    ║    3.50x    ║
╠══════════╬═════════════╬═════════════╬═════════════╣
║    CE    ║    2.75x    ║    4.50x    ║    8.00x    ║
╠══════════╬═════════════╬═════════════╬═════════════╣
║  Service ║      -      ║     9.0x    ║    27.0x    ║
╚══════════╩═════════════╩═════════════╩═════════════╝
\`\`\`
Only 4 or 5 Service symbols trigger a payout, making it a high-risk, high-reward.`,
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
      } else if (bet > 100) {
        if (interaction.member.roles.cache.some((role) => role.id === ROLES.HIGH_STAKES)) {
          if (bet > 400) {
            // HIGH STAKES ROLE 1381608811281776740
            return interaction.editReply({ content: `The maximum bet for high stakes is 400 Casino Credits!` }).catch(() => {
              console.log(`Bot timed out`);
            });
          }
        } else {
          return interaction.editReply({ content: `The maximum bet is 100 Casino Credits!` }).catch(() => {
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
    // Generate the slot results
    const reels = Array.from({ length: 5 }, () => buildReel(symbolWeights));
    const result = reels.map((reel) => reel[Math.floor(Math.random() * reel.length)]);
    const results = checkPayout(result);
    const payout = results.multiplier * bet;
    const payoutSymbol = results.symbol;
    const payoutCount = results.count;
    // Start the visual display of the slot machine
    const slotEmbed = new EmbedBuilder()
      .setColor('#1a8348')
      .setTitle(`SLOT MACHINE | Bet: ${bet}`)
      .setDescription(
        `
## <a:s_one:1402051941848060037> <a:s_two:1402051956234780672> <a:s_three:1402051978779033690> <a:s_four:1402051990820749433> <a:s_five:1402052001893711872>
\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
      )
      .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
    await interaction.editReply({ content: `<@${interaction.user.id}>`, embeds: [slotEmbed] }).catch(() => {
      console.log(`Bot timed out`);
    });
    // Wait a second for each reel to "spin"
    let Emojis = [
      `a:s_one:1402051941848060037`,
      `a:s_two:1402051956234780672`,
      `a:s_three:1402051978779033690`,
      `a:s_four:1402051990820749433`,
      `a:s_five:1402052001893711872`,
    ];
    for (let i = 0; i < reels.length; i++) {
      Emojis[i] = finalEmojis[result[i]];
      await new Promise<void>((resolve) => {
        setTimeout(() => {
          resolve();
        }, 200);
      });
      await slotEmbed.setDescription(`
          ## <${Emojis[0]}> <${Emojis[1]}> <${Emojis[2]}> <${Emojis[3]}> <${Emojis[4]}>
          \n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`);
      await interaction.editReply({ embeds: [slotEmbed] }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
    // Finalize the slot results
    // Settle as changes to the current row, not by saving the copy read before the spin, which a withdrawal or
    // another game may have changed since.
    if (payout > 0) {
      db.credit = (await adjustCasino(playerProfile.id, { credit: payout, won: payout, pot: -payout })).after;
      void recordCasinoRound(interaction.user.id, 'slots', bet, payout, { symbol: payoutSymbol, count: payoutCount });
      //
      await slotEmbed
        .setDescription(
          `
          ## <${Emojis[0]}> <${Emojis[1]}> <${Emojis[2]}> <${Emojis[3]}> <${Emojis[4]}>
-# You won on **${payoutCount}** ${payoutSymbol} symbols!
          \n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
        )
        .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
      await interaction
        .editReply({ content: `You won on ${payoutSymbol}! You won ${payout} Casino Credits.`, embeds: [slotEmbed] })
        .catch(() => {
          console.log(`Bot timed out`);
        });
    } else {
      db.credit = (await adjustCasino(playerProfile.id, { lost: bet, pot: bet })).after;
      void recordCasinoRound(interaction.user.id, 'slots', bet, 0);
      await slotEmbed
        .setDescription(
          `
          ## <${Emojis[0]}> <${Emojis[1]}> <${Emojis[2]}> <${Emojis[3]}> <${Emojis[4]}>
-# You did not get any combos!
          \n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
        )
        .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
      await interaction.editReply({ content: `You lost your bet of ${bet} Casino Credits.`, embeds: [slotEmbed] }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
  }
}

function buildReel(weightings: Record<string, number>): string[] {
  const reel: string[] = [];
  for (const [symbol, count] of Object.entries(weightings)) {
    for (let i = 0; i < count; i++) {
      // Scale weights to a larger range
      reel.push(symbol);
    }
  }
  return reel;
}

function checkPayout(result: string[]): { multiplier: number; symbol: string | null; count: number } {
  const symbolCounts: Record<string, number> = {};
  for (const symbol of result) {
    symbolCounts[symbol] = (symbolCounts[symbol] || 0) + 1;
  }
  for (const symbol in symbolCounts) {
    const count = symbolCounts[symbol];
    const symbolPayout = symbolPayouts[symbol];
    if (!symbolPayout) continue;
    //
    for (let matches = 5; matches >= 3; matches--) {
      if (count >= matches && symbolPayout[matches]) {
        return {
          multiplier: symbolPayout[matches],
          symbol: symbol,
          count: matches,
        };
      }
    }
  }
  return {
    // No matches
    multiplier: 0,
    symbol: null,
    count: 0,
  };
}
