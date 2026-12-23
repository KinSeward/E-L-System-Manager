import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, EmbedBuilder, MessageFlags } from 'discord.js';
import type { ButtonInteraction } from 'discord.js';
import crypto from 'node:crypto';
import { CHIPS_ICON_URL, OWNER_USER_ID, ROLES } from '../../lib/constants';
import { adjustCasino, type CasinoChange } from '../../lib/balances';
import { CasinoAccount } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { recordCasinoRound } from '../../lib/events';

//--Blackjack Command--//

interface Card {
  value: number;
  name: string;
  /** Shuffle key: 0 until the first shuffle, then a one-element Uint32Array. */
  rand: number | Uint32Array;
  emoji: string;
}

/** Cards keyed by an arbitrary string; dealing removes keys as cards leave the deck. */
type Deck = Record<string, Card>;

/**
 * A hand is a flat `Card[]` until the player splits, after which it becomes `[[Card[]], [Card[]]]`.
 * The game logic switches on that shape at runtime (and rewrites totals from numbers to display
 * strings), so hands and totals are deliberately left loosely typed to keep this port behaviour-identical.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Hand = any;

let gameCount = 0;
const activeBlackjackPlayers = new Set<string>();
const SHOE_GAME_LIMIT = 8;
interface BlackjackShoe {
  id: number;
  seed: string;
  commitment: string;
  gamesPlayed: number;
  revealed: boolean;
}
let currentShoe: BlackjackShoe = {
  id: 1,
  seed: '',
  commitment: '',
  gamesPlayed: 0,
  revealed: false,
};
let previousShoeReveal: { id: number; commitment: string; seed: string } | null = null;

export async function blackjack(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const subcommand = interaction.options.getSubcommand();
  //
  if (subcommand === `get-game-rules`) {
    const rulesEmbed = new EmbedBuilder().setColor('#1a8348').setTitle(`BLACKJACK GAME RULES`).addFields(
      { name: `Objective`, value: `The goal of Blackjack is to beat the dealer's hand without going over 21.` },
      {
        name: `Card Values`,
        value: `Cards <:2R:1378144024359207064>-<:10R:1378144375690887321> are worth their face value, picture cards (<:JR:1378144924351987953>, <:QR:1378144955650019482>, <:KR:1378144984288460880>) are worth 10, and Aces (<:AR:1378144468628279458>) can be worth 1 or 11, depending on whether 11 will put you over 21.`,
      },
      {
        name: `Gameplay`,
        value: `You start with two cards. You can choose to "hit" (take another card) or "stand" (take no more cards). You can also "double down" (which will double your bet and give you ONLY one more card, and then automatically stand) or "split" (if you have two cards of the same value, you can split them into two hands). You can only split ONCE at the beginning of your go.`,
      },
      {
        name: `Dealer Rules`,
        value: `The dealer must hit until their hand is worth at least 17. If the dealer busts (goes over 21), you automatically win.`,
      },
      {
        name: `Winning`,
        value: `If your hand is closer to 21 than the dealer's without going over 21, you win. If you go over 21, you bust and lose your bet. If you tie with the dealer, it's called a push and your bet is returned to your account.`,
      },
      {
        name: `Payouts`,
        value: `If you win, you receive your bet back doubled. If you double down and win, you receive your original bet x4 over. If you split and win both hands, you receive double your bet back for per hand.`,
      },
      {
        name: `Blackjack`,
        value: `If you get a total of 21 with your first two cards, it's called a Blackjack and you win 2.5 times your bet (unless the dealer also has a Blackjack, in which case it's a push).`,
      },
    );
    await interaction.editReply({ embeds: [rulesEmbed] });
  } else if (subcommand === `play`) {
    await interaction.editReply({ content: `<a:loading:1361778653788110979> Setting up game...` });
    //
    const playerProfile = interaction.user;
    const [db, created] = await CasinoAccount.findOrCreate({ where: { userId: playerProfile.id } });
    await db.reload();
    let bet = await interaction.options.getInteger('bet', true);
    if (bet <= 0) {
      return interaction.editReply({ content: `You must bet at least 5 Casino Credits!` }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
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
    //
    if (interaction.user.id !== OWNER_USER_ID) {
      if (bet % 5 !== 0 || bet <= 0) {
        return interaction.editReply({ content: `The casino only accepts bets in increments of 5!` }).catch(() => {
          console.log(`Bot timed out`);
        });
      } else if (bet > 500) {
        if (interaction.member.roles.cache.some((role) => role.id === ROLES.HIGH_STAKES)) {
          if (bet > 2000) {
            // HIGH STAKES ROLE 1381608811281776740
            return interaction.editReply({ content: `The maximum bet for high stakes is 2000 Casino Credits!` }).catch(() => {
              console.log(`Bot timed out`);
            });
          }
        } else {
          return interaction.editReply({ content: `The maximum bet is 500 Casino Credits!` }).catch(() => {
            console.log(`Bot timed out`);
          });
        }
      }
    }
    if (activeBlackjackPlayers.has(playerProfile.id)) {
      return interaction.editReply({ content: `You already have a blackjack game in progress!` }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
    activeBlackjackPlayers.add(playerProfile.id);
    try {
      // Locked check-and-take in one transaction: if it fails, nothing was taken, so there is nothing to refund.
      const stake = await adjustCasino(playerProfile.id, { credit: -bet });
      if (!stake.ok) {
        activeBlackjackPlayers.delete(playerProfile.id);
        return interaction.editReply({ content: `You don't have enough Casino Credits to stake this bet!` }).catch(() => {
          console.log(`Bot timed out`);
        });
      }
      db.credit = stake.after;
    } catch (error) {
      activeBlackjackPlayers.delete(playerProfile.id);
      console.error('Failed to start blackjack round', error);
      return interaction.editReply({ content: `The blackjack game could not be started. Your bet was not taken.` }).catch(() => {
        console.log(`Bot timed out`);
      });
    }
    //
    await interaction.editReply({ content: `||<a:loading:1361778653788110979> Dealing cards...` }).catch(() => {
      console.log(`Bot timed out`);
    });
    if (currentShoe.gamesPlayed >= SHOE_GAME_LIMIT) {
      startNewBlackjackShoe();
    }
    currentShoe.gamesPlayed += 1;
    //
    let playerHand = dealCards([], 2);
    let currentHand = 0; // Current hand index for split hands
    let handBet = bet;
    let splitHandBets: number[] | null = null;
    let dealerHand = dealCards([], 1);
    //
    interaction.editReply({ content: '', embeds: [showHands(db, bet, playerHand, dealerHand, interaction, true)] }).catch(() => {
      console.log(`Bot timed out`);
    });
    //
    const adjustment = await interaction
      .editReply({ content: `||<@${playerProfile.id}>||`, components: [updateButtons(db, bet, playerHand, dealerHand, currentHand, handBet)] })
      .catch(() => {
        console.log(`Bot timed out`);
      });
    if (!adjustment) {
      activeBlackjackPlayers.delete(playerProfile.id);
      await adjustCasino(playerProfile.id, { credit: bet });
      return;
    }
    const filter = (i: ButtonInteraction<'cached'>) => i.member.roles.cache.some((role) => role.id === ROLES.EL); //  E&L Role ID (1213878454865502258)
    if (adjustment) {
      const collector = adjustment.createMessageComponentCollector({
        componentType: ComponentType.Button,
        filter,
        time: 60000, // 1 minute to make a decision
      });
      //
      let playerIsPlaying = true;
      let actionInProgress = false;
      let handTerminal = false;
      const playerinfo = calculateTotals(playerHand);
      let playerTotals = playerinfo[0];
      if (playerTotals === 21) {
        await interaction.editReply({ components: [] }).catch(() => {
          console.log(`Bot timed out`);
        });
        playerIsPlaying = false; // Player has blackjack, no need to continue
      } else {
        collector.on('collect', async (i) => {
          if (i.user.id !== interaction.user.id) {
            return i.reply({ content: `This is not your game!`, flags: MessageFlags.Ephemeral }).catch(() => {
              console.log(`Bot timed out`);
            });
          }
          if (actionInProgress) {
            return i.reply({ content: `Please wait for the current action to finish!`, flags: MessageFlags.Ephemeral }).catch(() => {
              console.log(`Bot timed out`);
            });
          }
          actionInProgress = true;
          // A double down or split that can't go ahead: put the buttons back and say why. The click was already
          // answered (and the answer deleted) by the time this runs, so it must be a follow-up, not a reply.
          const refuse = async (content: string) => {
            actionInProgress = false;
            await interaction
              .editReply({ components: [updateButtons(db, bet, playerHand, dealerHand, currentHand, handBet)] })
              .catch(() => console.log(`Bot timed out`));
            await i.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => console.log(`Bot timed out`));
          };
          if (i.customId === `hit`) {
            await interaction.editReply({ components: [] }).catch(() => {
              console.log(`Bot timed out`);
            });
            if (playerHand[1].constructor !== Array) {
              await i.reply({ content: `You chose to hit!`, flags: MessageFlags.Ephemeral }).catch(() => {
                console.log(`Bot timed out`);
              });
              i.deleteReply().catch(() => {
                console.log(`Bot timed out`);
              });
              playerHand = await dealCards(playerHand, 1);
              const playerinf = await calculateTotals(playerHand);
              let playerTotal = playerinf[0];
              if (playerTotal >= 21) {
                handTerminal = true;
                await collector.stop();
              }
            } else {
              await i.reply({ content: `You chose to hit!`, flags: MessageFlags.Ephemeral }).catch(() => {
                console.log(`Bot timed out`);
              });
              i.deleteReply().catch(() => {
                console.log(`Bot timed out`);
              });
              playerHand[currentHand][0] = await dealCards(playerHand[currentHand][0], 1);
              const playerinf = await calculateTotals(playerHand[currentHand][0]);
              let playerTotal = playerinf[0];
              if (playerTotal >= 21) {
                if (currentHand < 1) {
                  currentHand++;
                  if (calculateTotals(playerHand[currentHand][0])[0] === 21) {
                    await collector.stop();
                  }
                } else {
                  handTerminal = true;
                  await collector.stop();
                }
              }
            }
            await interaction
              .editReply({
                embeds: [showHands(db, bet, playerHand, dealerHand, currentHand, true)],
                components: handTerminal ? [] : [updateButtons(db, bet, playerHand, dealerHand, currentHand, handBet)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          } else if (i.customId === `stand`) {
            await interaction.editReply({ components: [] }).catch(() => {
              console.log(`Bot timed out`);
            });
            await i.reply({ content: `You chose to stand!`, flags: MessageFlags.Ephemeral }).catch(() => {
              console.log(`Bot timed out`);
            });
            if (playerHand[1].constructor !== Array) {
              i.deleteReply().catch(() => {
                console.log(`Bot timed out`);
              });
              await collector.stop();
            } else {
              i.deleteReply().catch(() => {
                console.log(`Bot timed out`);
              });
              if (currentHand === 0) {
                currentHand++;
                if (calculateTotals(playerHand[currentHand][0])[0] === 21) {
                  await collector.stop();
                }
                await interaction
                  .editReply({
                    embeds: [showHands(db, bet, playerHand, dealerHand, currentHand, true)],
                    components: [updateButtons(db, bet, playerHand, dealerHand, currentHand, handBet)],
                  })
                  .catch(() => {
                    console.log(`Bot timed out`);
                  });
              } else {
                await collector.stop();
              }
            }
          } else if (i.customId === `double`) {
            await interaction.editReply({ components: [] }).catch(() => {
              console.log(`Bot timed out`);
            });
            // Double down logic
            await i.reply({ content: `You chose to double down!`, flags: MessageFlags.Ephemeral }).catch(() => {
              console.log(`Bot timed out`);
            });
            await i.deleteReply().catch(() => console.log(`Bot timed out`));
            // The extra stake is checked and taken in one locked step before the card is dealt.
            if (playerHand[1].constructor === Array) {
              const doubleBet = handBet;
              const activeHand = playerHand[currentHand][0];
              const allowed = activeHand.length === 2 && calculateTotals(activeHand)[0] < 21;
              const stake = allowed ? await adjustCasino(playerProfile.id, { credit: -doubleBet }) : null;
              if (!stake?.ok) return refuse(`You can't double down this hand!`);
              db.credit = stake.after;
              playerHand[currentHand][0] = await dealCards(playerHand[currentHand][0], 1);
              splitHandBets![currentHand] *= 2;
              bet += doubleBet;
            } else {
              const stake = playerHand.length === 2 ? await adjustCasino(playerProfile.id, { credit: -bet }) : null;
              if (!stake?.ok) return refuse(`You can't double down this hand!`);
              db.credit = stake.after;
              playerHand = await dealCards(playerHand, 1);
              bet *= 2; // Double the bet
            }
            //
            await interaction.editReply({ embeds: [showHands(db, bet, playerHand, dealerHand, currentHand, true)] }).catch(() => {
              console.log(`Bot timed out`);
            });
            if (playerHand[1].constructor === Array) {
              if (currentHand < 1) {
                currentHand++;
                await interaction
                  .editReply({
                    embeds: [showHands(db, bet, playerHand, dealerHand, currentHand, true)],
                    components: [updateButtons(db, bet, playerHand, dealerHand, currentHand, handBet)],
                  })
                  .catch(() => {
                    console.log(`Bot timed out`);
                  });
              } else {
                await collector.stop();
              }
            } else {
              await collector.stop();
            }
          } else if (i.customId === `split`) {
            await interaction.editReply({ components: [] }).catch(() => {
              console.log(`Bot timed out`);
            });
            // Split logic
            await i.reply({ content: `You chose to split!`, flags: MessageFlags.Ephemeral });
            i.deleteReply().catch(() => {
              console.log(`Bot timed out`);
            });
            const canSplit = playerHand.length === 2 && playerHand[0].value === playerHand[1].value;
            // The second hand's stake is checked and taken in one locked step before anything changes.
            const splitStake = canSplit ? await adjustCasino(playerProfile.id, { credit: -bet }) : null;
            if (splitStake?.ok) {
              db.credit = splitStake.after;
              if (playerHand[0].name === 'Ace' && playerHand[1].name === 'Ace') {
                playerHand[0].value = 11;
                playerHand[1].value = 11;
              }
              const splitAces = playerHand[0].name === 'Ace' && playerHand[1].name === 'Ace';
              const firstCard = [playerHand[0]];
              const secondCard = [playerHand[1]];
              //
              handBet = bet;
              splitHandBets = [bet, bet];
              bet *= 2; // Double the bet
              //
              currentHand = 0; // Reset current hand to first hand after split
              playerHand = await [[dealCards(firstCard, 1)], [dealCards(secondCard, 1)]]; // First hand
              let splitComplete = false;
              if ((await calculateTotals(playerHand[0][0])[0]) === 21) {
                currentHand++; // If first hand is blackjack, move to second hand
                if ((await calculateTotals(playerHand[1][0])[0]) === 21) {
                  splitComplete = true;
                  handTerminal = true;
                  await collector.stop();
                }
              } // If second hand is blackjack, move to end
              if (splitAces) {
                splitComplete = true;
                handTerminal = true;
              }
              await interaction
                .editReply({
                  embeds: [showHands(db, bet, playerHand, dealerHand, currentHand, true)],
                  components: splitComplete ? [] : [updateButtons(db, bet, playerHand, dealerHand, currentHand, handBet)],
                })
                .catch(() => {
                  console.log(`Bot timed out`);
                });
              if (splitAces) {
                await collector.stop();
              }
            } else {
              return refuse(`You can't split this hand!`);
            }
          }
          actionInProgress = false;
        });
        collector.on('end', async (collected, reason) => {
          playerIsPlaying = false;
        });
      }
      //
      while (playerIsPlaying) {
        await new Promise((resolve) => setTimeout(resolve, 200)); // Wait for player to finish their turn
      }
      //
      const playerinf = calculateTotals(playerHand, currentHand);
      let playerTotal = null;
      let playerTotal1 = null;
      let playerTotal2 = null;
      if (playerHand[1].constructor === Array) {
        playerTotal1 = playerinf[0];
        playerTotal2 = playerinf[1];
        if (playerTotal1 > 21 && playerTotal2 > 21) {
          const handBets = splitHandBets ?? [bet / 2, bet / 2];
          const result = await settleSplitHands(db, playerHand, dealerHand, handBets);
          return interaction.editReply({ content: result, components: [], embeds: [showHands(db, bet, playerHand, dealerHand, interaction)] }).catch(() => {
            console.log(`Bot timed out`);
          });
        }
      } else {
        playerTotal = playerinf[0];
        if (playerTotal > 21) {
          const result = await distributeWinnings(db, bet, 'bust', false);
          return interaction.editReply({
            content: `You busted - Dealer wins! ${result}`,
            embeds: [showHands(db, bet, playerHand, dealerHand, currentHand)],
            components: [],
          }).catch(() => {
            console.log(`Bot timed out`);
          });
        }
        if (isNaturalBlackjack(playerHand)) {
          const dealerUpcardValue = dealerHand[0]?.value;
          if (dealerUpcardValue === 10 || dealerUpcardValue === 11) {
            dealerHand = dealCards(dealerHand, 1);
            if (isNaturalBlackjack(dealerHand)) {
              const result = await distributeWinnings(db, bet, 'push', false);
              return interaction
                .editReply({
                  content: `Both you and the dealer got blackjack - Push! ${result}`,
                  embeds: [showHands(db, bet, playerHand, dealerHand, currentHand)],
                  components: [],
                })
                .catch(() => {
                  console.log(`Bot timed out`);
                });
            }
          }
          const result = await distributeWinnings(db, bet, 'win', 'blackjack');
          return interaction
            .editReply({
              content: `You got blackjack! ${result}`,
              embeds: [showHands(db, bet, playerHand, dealerHand, currentHand)],
              components: [],
            })
            .catch(() => {
              console.log(`Bot timed out`);
            });
        }
      }
      // Deal the dealer's hole card only after the player turn is complete
      // and at least one player hand remains eligible to play.
      if (dealerHand.length === 1) {
        dealerHand = dealCards(dealerHand, 1);
      }
      //
      await interaction
        .editReply({
          content: `<a:loading:1361778653788110979> Dealer's turn...`,
          embeds: [showHands(db, bet, playerHand, dealerHand, currentHand)],
          components: [],
        })
        .catch(() => {
          console.log(`Bot timed out`);
        });
      // Dealer's turn
      let x = 0;
      while (calculateTotals(dealerHand)[0] < 17) {
        x = ++x;
        dealerHand = dealCards(dealerHand, 1);
        await interaction.editReply({ embeds: [showHands(db, bet, playerHand, dealerHand, interaction)] }).catch(() => {
          console.log(`Bot timed out`);
        });
        // Blackcheck check after first card
        if (x < 2) {
          if (playerHand[1]?.constructor !== Array) {
            if (isNaturalBlackjack(playerHand) && !isNaturalBlackjack(dealerHand)) {
              // If player has blackjack
              const result = await distributeWinnings(db, bet, 'win', 'blackjack');
              return interaction
                .editReply({
                  content: `You got blackjack! ${result}`,
                  embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
                  components: [],
                })
                .catch(() => {
                  console.log(`Bot timed out`);
                });
            }
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 1000)); // Wait for player to register dealer's new card
      }
      //
      if (playerHand[1]?.constructor === Array) {
        const handBets = splitHandBets ?? [bet / 2, bet / 2];
        const result = await settleSplitHands(db, playerHand, dealerHand, handBets);
        return interaction
          .editReply({
            content: result,
            embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
            components: [],
          })
          .catch(() => {
            console.log(`Bot timed out`);
          });
      }
      const dealerinf = calculateTotals(dealerHand);
      let dealerTotal = dealerinf[0];
      if (dealerTotal > 21) {
        if (playerHand[1].constructor === Array) {
          if (playerTotal1 <= 21 && playerTotal2 <= 21) {
            const result = await distributeWinnings(db, bet, 'win', 'split');
            return interaction
              .editReply({
                content: `Dealer busted - You win both hands! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          } else if ((playerTotal1 <= 21 && playerTotal2 > 21) || (playerTotal2 <= 21 && playerTotal1 > 21)) {
            const result = await distributeWinnings(db, bet, 'push', false);
            return interaction
              .editReply({
                content: `Dealer busted - You won on one hand, but busted on the other! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
        } else {
          const result = await distributeWinnings(db, bet, 'win', false);
          return interaction
            .editReply({
              content: `Dealer busted - You win! ${result}`,
              embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
            })
            .catch(() => {
              console.log(`Bot timed out`);
            });
        }
      } else if (isNaturalBlackjack(dealerHand) && playerHand[1]?.constructor !== Array) {
        if (isNaturalBlackjack(playerHand)) {
          const result = await distributeWinnings(db, bet, 'push', false);
          return interaction
            .editReply({
              content: `Both you and the dealer got blackjack - Push! ${result}`,
              embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
            })
            .catch(() => {
              console.log(`Bot timed out`);
            });
        }
        const result = await distributeWinnings(db, bet, 'bust', false);
        return interaction
          .editReply({
            content: `Dealer got blackjack! ${result}`,
            embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
          })
          .catch(() => {
            console.log(`Bot timed out`);
          });
      }
      // Determine winner
      if (playerHand[1].constructor === Array) {
        // Win over both hands
        if (playerTotal1 <= 21 && playerTotal2 <= 21) {
          if (playerTotal1 > dealerTotal && playerTotal1 <= 21 && playerTotal2 > dealerTotal && playerTotal2 <= 21) {
            const result = await distributeWinnings(db, bet, 'win', 'split');
            return interaction
              .editReply({ content: `You win both hands! ${result}`, embeds: [showHands(db, bet, playerHand, dealerHand, interaction)] })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
          // Win either hand, but lose the other,
          else if (
            (playerTotal1 > dealerTotal && playerTotal1 <= 21 && playerTotal2 < dealerTotal && playerTotal2 <= 21) ||
            (playerTotal2 > dealerTotal && playerTotal2 <= 21 && playerTotal1 < dealerTotal && playerTotal1 <= 21)
          ) {
            const result = await distributeWinnings(db, bet, 'win', 'win-push');
            return interaction
              .editReply({
                content: `You won on one hand, but lost over the other! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
          // Lose both hands,
          else if (playerTotal1 < dealerTotal && playerTotal1 <= 21 && playerTotal2 < dealerTotal && playerTotal2 <= 21) {
            const result = await distributeWinnings(db, bet, 'bust', false);
            return interaction
              .editReply({
                content: `Dealer wins over both hands! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
          // Push both hands,
          else if (playerTotal1 === dealerTotal && playerTotal1 <= 21 && playerTotal2 === dealerTotal && playerTotal2 <= 21) {
            const result = await distributeWinnings(db, bet, 'push', false);
            return interaction
              .editReply({
                content: `Push over both hands! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
          // Push one hand, win the other,
          else if (
            (playerTotal1 === dealerTotal && playerTotal1 <= 21 && playerTotal2 > dealerTotal && playerTotal2 <= 21) ||
            (playerTotal2 === dealerTotal && playerTotal2 <= 21 && playerTotal1 > dealerTotal && playerTotal1 <= 21)
          ) {
            const result = await distributeWinnings(db, bet, 'push', false);
            return interaction
              .editReply({
                content: `Push over one hand, but won over the other! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
          // Push one hand, lose the other
          else if (
            (playerTotal1 < dealerTotal && playerTotal1 <= 21 && playerTotal2 === dealerTotal && playerTotal2 <= 21) ||
            (playerTotal2 < dealerTotal && playerTotal2 <= 21 && playerTotal1 === dealerTotal && playerTotal1 <= 21)
          ) {
            const result = await distributeWinnings(db, bet, 'push', 'push-bust');
            return interaction
              .editReply({
                content: `Dealer won over one hand, but you pushed over the other! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
        } else if (playerTotal1 > 21 && playerTotal2 <= 21) {
          // If one of the hands is bust, revert to the code for a single hand
          if (playerTotal2 > dealerTotal) {
            const result = await distributeWinnings(db, bet, 'push', false);
            return interaction
              .editReply({
                content: `You win over the second hand! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          } else if (playerTotal2 < dealerTotal) {
            const result = await distributeWinnings(db, bet, 'bust', false);
            return interaction
              .editReply({
                content: `Dealer wins over the second hand! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          } else {
            const result = await distributeWinnings(db, bet, 'push', 'push-bust');
            return interaction
              .editReply({
                content: `Push on the second hand! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
        } else if (playerTotal2 > 21 && playerTotal1 <= 21) {
          if (playerTotal1 > dealerTotal) {
            const result = await distributeWinnings(db, bet, 'push', false);
            return interaction
              .editReply({
                content: `You win over the first hand! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          } else if (playerTotal1 < dealerTotal) {
            const result = await distributeWinnings(db, bet, 'bust', false);
            return interaction
              .editReply({
                content: `Dealer wins over the first hand! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          } else {
            const result = await distributeWinnings(db, bet, 'push', 'push-bust');
            return interaction
              .editReply({
                content: `Push on the first hand! ${result}`,
                embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
              })
              .catch(() => {
                console.log(`Bot timed out`);
              });
          }
        }
      } else {
        if (playerTotal > dealerTotal) {
          const result = await distributeWinnings(db, bet, 'win', false);
          return interaction
            .editReply({
              content: `You win over the dealer! ${result}`,
              embeds: [showHands(db, bet, playerHand, dealerHand, interaction)],
            })
            .catch(() => {
              console.log(`Bot timed out`);
            });
        } else if (playerTotal < dealerTotal) {
          const result = await distributeWinnings(db, bet, 'bust', false);
          return interaction
            .editReply({ content: `Dealer wins over you! ${result}`, embeds: [showHands(db, bet, playerHand, dealerHand, interaction)] })
            .catch(() => {
              console.log(`Bot timed out`);
            });
        } else {
          const result = await distributeWinnings(db, bet, 'push', false);
          return interaction
            .editReply({ content: `Push! ${result}`, embeds: [showHands(db, bet, playerHand, dealerHand, interaction)] })
            .catch(() => {
              console.log(`Bot timed out`);
            });
        }
      }
    }
  }
}

function shuffleDeck(seed: string): Deck {
  const cardKeys = Object.keys(Cards);
  for (let i = cardKeys.length - 1; i > 0; i--) {
    const randomWord = crypto
      .createHash('sha256')
      .update(seed)
      .update(':')
      .update(i.toString())
      .digest();
    const randomValue = randomWord.readUInt32BE(0);
    const j = randomValue % (i + 1);
    [cardKeys[i], cardKeys[j]] = [cardKeys[j], cardKeys[i]];
  }
  const shuffled: Deck = {};
  for (const key of cardKeys) {
    shuffled[key] = Cards[key];
  }
  return shuffled;
}

function startNewBlackjackShoe() {
  if (currentShoe.gamesPlayed > 0) {
    previousShoeReveal = {
      id: currentShoe.id,
      commitment: currentShoe.commitment,
      seed: currentShoe.seed,
    };
  }
  const seed = crypto.randomBytes(32).toString('hex');
  communityDeck = shuffleDeck(seed);
  const cardOrder = Object.keys(communityDeck);
  const commitment = crypto.createHash('sha256').update(JSON.stringify(cardOrder)).digest('hex');
  currentShoe = {
    id: currentShoe.id + 1,
    seed,
    commitment,
    gamesPlayed: 0,
    revealed: false,
  };
}

function updateButtons(db: CasinoAccount, bet: number, playerHand: Hand, dealerHand: Hand, currentHand = 0, handBet = bet / 2) {
  let canDouble = false;
  if (playerHand[1]?.constructor === Array) {
    const activeHand = playerHand[currentHand][0];
    const doubleBet = handBet;
    if (db.credit >= doubleBet && activeHand.length === 2 && calculateTotals(activeHand)[0] < 21 && dealerHand.length === 1) {
      canDouble = true;
    }
  } else if (db.credit >= bet && playerHand.length === 2 && dealerHand.length === 1) {
    canDouble = true; // Player can double down only if they have 2 cards and the dealer still has a hole card to draw
  }
  let canSplit = false;
  if (
    db.credit >= bet &&
    playerHand.length === 2 &&
    playerHand[0].value === playerHand[1].value &&
    dealerHand.length === 1 &&
    playerHand[1].constructor !== Array
  ) {
    canSplit = true; // Player can split only if they have 2 cards of the same value
  }
  //
  const hitbutton = new ButtonBuilder().setCustomId(`hit`).setLabel(`Hit`).setStyle(ButtonStyle.Success);
  const standbutton = new ButtonBuilder().setCustomId(`stand`).setLabel(`Stand`).setStyle(ButtonStyle.Danger);
  const doublebutton = new ButtonBuilder()
    .setCustomId(`double`)
    .setLabel(`Double Down`)
    .setStyle(ButtonStyle.Primary)
    .setDisabled(!canDouble); // Disable if player can't double down
  const splitbutton = new ButtonBuilder().setCustomId(`split`).setLabel(`Split`).setStyle(ButtonStyle.Primary).setDisabled(!canSplit); // Disable if player can't split
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(hitbutton, standbutton, doublebutton, splitbutton);
  return row;
}

function dealCards(hand: Hand, cards: number): Hand {
  if (Object.keys(communityDeck).length === 0) {
    startNewBlackjackShoe();
  }
  for (let i = 0; i < cards; i++) {
    if (Object.keys(communityDeck).length === 0) {
      startNewBlackjackShoe();
    }
    const card = getRandomCard(communityDeck);
    hand.push(communityDeck[card]);
    try {
      delete communityDeck[card];
    } catch (err) {
      console.log(`Card removal failed, likely tried to delete an already removed card`);
    } // Remove the card from the deck to prevent duplicates
  }
  return hand;
}

function getRandomCard(deck: Deck): string {
  const cardKeys = Object.keys(deck);
  const randomCardKey = cardKeys[0];
  return randomCardKey;
}

function isNaturalBlackjack(hand: Hand): boolean {
  return hand.length === 2 && calculateTotals(hand)[0] === 21;
}

async function settleSplitHands(
  db: CasinoAccount,
  playerHand: Hand,
  dealerHand: Hand,
  handBets: number[],
): Promise<string> {
  activeBlackjackPlayers.delete(db.userId);
  const dealerNatural = isNaturalBlackjack(dealerHand);
  const dealerTotal = calculateTotals(dealerHand)[0];
  let payout = 0;
  let profit = 0;
  let lostStakes = 0;
  let totalStaked = 0;
  let wins = 0;
  let pushes = 0;
  let losses = 0;

  for (let index = 0; index < 2; index++) {
    const hand = playerHand[index][0];
    const stake = handBets[index] ?? 0;
    totalStaked += stake;
    const playerTotal = calculateTotals(hand)[0];

    let outcome: 'win' | 'push' | 'loss';
    if (dealerNatural) {
      outcome = 'loss';
    } else if (playerTotal > 21) {
      outcome = 'loss';
    } else if (dealerTotal > 21 || playerTotal > dealerTotal) {
      outcome = 'win';
    } else if (playerTotal === dealerTotal) {
      outcome = 'push';
    } else {
      outcome = 'loss';
    }

    if (outcome === 'win') {
      wins++;
      payout += stake * 2;
      profit += stake;
    } else if (outcome === 'push') {
      pushes++;
      payout += stake;
    } else {
      losses++;
      lostStakes += stake;
    }
  }

  await settle(db, { credit: payout, won: profit, lost: lostStakes, staked: totalStaked, pot: lostStakes - profit });
  void recordCasinoRound(db.userId, 'blackjack', totalStaked, payout, {
    result: wins === 2 ? 'win' : pushes === 2 ? 'push' : losses === 2 ? 'bust' : 'split',
  });

  if (wins === 2) return `You win both hands! You won ${payout} Casino Credits!`;
  if (pushes === 2) return `Push over both hands! You get ${payout} Casino Credits back.`;
  if (losses === 2) return `Dealer wins over both hands! You lost ${lostStakes} Casino Credits.`;
  if (wins === 1 && losses === 1) return `You won on one hand and lost the other! Net payout: ${payout} Casino Credits.`;
  if (wins === 1 && pushes === 1) return `You won on one hand and pushed the other! Net payout: ${payout} Casino Credits.`;
  if (losses === 1 && pushes === 1) return `You lost on one hand and pushed the other! Net payout: ${payout} Casino Credits.`;
  return `Your split hands were settled! Net payout: ${payout} Casino Credits.`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function calculateTotals(hand: Hand, currentHand?: number): any[] {
  if (Array.isArray(hand?.[0]) && Array.isArray(hand?.[0]?.[0]) && Array.isArray(hand?.[1]?.[0])) {
    const hand1 = calculateTotals(hand[0][0]);
    const hand2 = calculateTotals(hand[1][0]);
    return [hand1[0], hand2[0]];
  }
  // Sort hands by card value for display
  if (currentHand !== undefined && currentHand > 0) {
    const hand1 = calculateTotals(hand[0][0]);
    const hand2 = calculateTotals(hand[1][0]);
    return [hand1[0], hand2[0]];
  }
  // Calculate total for a single hand
  const AceCount = hand.filter((card: Card) => card.value === 11).length;
  let Total = 0;
  for (const card of hand) {
    Total += card.value;
  }
  let RealAceCount = AceCount;
  if (AceCount > 0 && Total > 21) {
    // If total is over 21 and there are Aces, treat them as 1
    for (let i = 0; i < AceCount; i++) {
      if (Total > 21) {
        Total -= 10; // Convert Ace from 11 to 1
        RealAceCount--;
        const index = hand.findIndex((card: Card) => card.value === 11);
        hand.splice(index, 1, OneAce); // Replace Ace with OneAce
      } else {
        break;
      }
    }
  }
  return [Total, RealAceCount];
}

function getShoeReassurance(): string {
  const gamesPlayed = Math.min(currentShoe.gamesPlayed, SHOE_GAME_LIMIT);
  const gamesRemaining = Math.max(0, SHOE_GAME_LIMIT - gamesPlayed);
  const progress = `${'▰'.repeat(gamesPlayed)}${'▱'.repeat(gamesRemaining)}`;
  const nextCardColours = Object.keys(communityDeck)
    .slice(0, 8)
    .map((cardKey) => (/R(?:2)?$/.test(cardKey) ? blankCards.RB.emoji : blankCards.BB.emoji))
    .join('');
  return `\n-# **Shared Deck:** ${progress} • ${gamesRemaining} of ${SHOE_GAME_LIMIT} games left\n-# **Next Cards:** ${nextCardColours || 'None yet'}\n-# ─────────────────────────────────────`;
}

function showHands(db: CasinoAccount, bet: number, playerHand: Hand, dealerHand: Hand, currentHand?: unknown, hideDealerHole = false) {
  const visibleDealerCards = hideDealerHole && dealerHand.length > 1 ? dealerHand.slice(0, 1) : dealerHand;
  const hiddenCard = hideDealerHole && dealerHand.length > 1 ? dealerHand[1] : null;
  const hiddenCardBlank = hiddenCard?.emoji.match(/([RB]):\d+>/)?.[1] === 'R' ? blankCards.RB.emoji : blankCards.BB.emoji;
  const dealerCards =
    visibleDealerCards.map((card: Card) => card.emoji).join(' ') + (hiddenCard ? ` ${hiddenCardBlank}` : '');
  // If player has split hands, show them separately
  if (playerHand[1].constructor === Array) {
    const playerCards = playerHand[0][0].map((card: Card) => card.emoji).join(' ');
    const playerCards2 = playerHand[1][0].map((card: Card) => card.emoji).join(' ');
    const playerinf1 = calculateTotals(playerHand[0][0]);
    let playerTotal = playerinf1[0];
    let playerAceCount = playerinf1[1];
    const playerinf2 = calculateTotals(playerHand[1][0]);
    let playerTotal2 = playerinf2[0];
    let playerAceCount2 = playerinf2[1];
    const dealerinf = calculateTotals(visibleDealerCards);
    let dealerTotal = dealerinf[0];
    let dealerAceCount = dealerinf[1];
    // Adjust totals for Aces
    if (playerAceCount > 0) {
      playerTotal = `${playerTotal - 10}/${playerTotal}`;
    }
    if (playerAceCount2 > 0) {
      playerTotal2 = `${playerTotal2 - 10}/${playerTotal2}`;
    }
    if (dealerAceCount > 0) {
      dealerTotal = `${dealerTotal - 10}/${dealerTotal}`;
    }
    if (playerTotal > 21) {
      playerTotal = `~~${playerTotal}~~`;
    }
    if (playerTotal2 > 21) {
      playerTotal2 = `~~${playerTotal2}~~`;
    }
    if (dealerTotal > 21) {
      dealerTotal = `~~${dealerTotal}~~`;
    }
    if (currentHand === 0) {
      const table = new EmbedBuilder()
        .setColor('#1a8348')
        .setTitle(`BLACKJACK TABLE | Bet: ${bet}`)
        .setDescription(
          `
**Dealer's Hand:**
# ${dealerCards} | ${dealerTotal}
**Your Hand:**
# -> ${playerCards} | ${playerTotal}
# ${playerCards2} | ${playerTotal2}\n
\n${getShoeReassurance()}\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
        )
        .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
      return table;
    } else if (currentHand === 1) {
      const table = new EmbedBuilder()
        .setColor('#1a8348')
        .setTitle(`BLACKJACK TABLE | Bet: ${bet}`)
        .setDescription(
          `
**Dealer's Hand:**
# ${dealerCards} | ${dealerTotal}
**Your Hand:**
# ${playerCards} | ${playerTotal}
# -> ${playerCards2} | ${playerTotal2}\n
\n${getShoeReassurance()}\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
        )
        .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
      return table;
    } else {
      const table = new EmbedBuilder()
        .setColor('#1a8348')
        .setTitle(`BLACKJACK TABLE | Bet: ${bet}`)
        .setDescription(
          `
**Dealer's Hand:**
# ${dealerCards} | ${dealerTotal}
**Your Hand:**
# ${playerCards} | ${playerTotal}
# ${playerCards2} | ${playerTotal2}\n
\n${getShoeReassurance()}\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
        )
        .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
      return table;
    }
  } else {
    const playerCards = playerHand.map((card: Card) => card.emoji).join(' ');
    const playerinf = calculateTotals(playerHand);
    let playerTotal = playerinf[0];
    let playerAceCount = playerinf[1];
    const dealerinf = calculateTotals(visibleDealerCards);
    let dealerTotal = dealerinf[0];
    let dealerAceCount = dealerinf[1];
    // Adjust totals for Aces
    if (playerAceCount > 0) {
      playerTotal = `${playerTotal - 10}/${playerTotal}`;
    }
    if (dealerAceCount > 0) {
      dealerTotal = `${dealerTotal - 10}/${dealerTotal}`;
    }
    if (playerTotal > 21) {
      playerTotal = `~~${playerTotal}~~`;
    }
    if (dealerTotal > 21) {
      dealerTotal = `~~${dealerTotal}~~`;
    }
    const table = new EmbedBuilder()
      .setColor('#1a8348')
      .setTitle(`BLACKJACK TABLE | Bet: ${bet}`)
      .setDescription(
        `
**Dealer's Hand:**
# ${dealerCards} | ${dealerTotal}
**Your Hand:**
# ${playerCards} | ${playerTotal}\n
\n${getShoeReassurance()}\n-# This is a simulated casino, all bets are for entertainment purposes only, have no monetary value, and do not contribute to your Total Tokens.`,
      )
      .setFooter({ text: `Credit Balance: ${db.credit}`, iconURL: CHIPS_ICON_URL });
    return table;
  }
}

/**
 * Pays out a finished round as changes to the current row (not by saving `db`, which was read when the round started)
 * and refreshes `db.credit` so the final table shows the real balance.
 */
async function settle(db: CasinoAccount, change: CasinoChange) {
  db.credit = (await adjustCasino(db.userId, change)).after;
}

async function distributeWinnings(db: CasinoAccount, bet: number, result: string, specials: string | boolean) {
  activeBlackjackPlayers.delete(db.userId);
  if (result === 'win') {
    let winnings = bet * 2; // Example: double the bet for a win
    if (specials === 'blackjack') {
      winnings = bet * 2.5; // Example: bonus for blackjack
    } else if (specials === 'win-push') {
      await settle(db, { credit: bet + bet / 2, won: bet / 2, staked: bet, pot: -bet / 2 });
      void recordCasinoRound(db.userId, 'blackjack', bet, bet + bet / 2, { result: 'win-push' });
      return `You won ${bet} Casino Credits!`;
    }
    await settle(db, { credit: winnings, won: winnings - bet, staked: bet, pot: -(winnings - bet) });
    void recordCasinoRound(db.userId, 'blackjack', bet, winnings, { result: specials === 'blackjack' ? 'blackjack' : 'win' });
    return `You won ${winnings} Casino Credits!`;
  } else if (result === 'push') {
    if (specials === 'push-bust') {
      await settle(db, { credit: bet / 2, lost: bet / 2, staked: bet, pot: bet / 2 });
      void recordCasinoRound(db.userId, 'blackjack', bet, bet / 2, { result: 'push-bust' });
      return `You get your original bet back of ${bet} Casino Credits.`;
    }
    await settle(db, { credit: bet, staked: bet });
    void recordCasinoRound(db.userId, 'blackjack', bet, bet, { result: 'push' });
    return `You get your bet back of ${bet} Casino Credits.`;
  } else if (result === 'bust') {
    await settle(db, { lost: bet, staked: bet, pot: bet });
    void recordCasinoRound(db.userId, 'blackjack', bet, 0, { result: 'bust' });
    return `You lost your bet of ${bet} Casino Credits.`;
  }
}

const blankCards: Deck = {
  'RB': { value: 0, name: 'Red Blank', rand: 0.0, emoji: '<:RB:1574193903287144448>' },
  'BB': { value: 0, name: 'Black Blank', rand: 0.0, emoji: '<:BB:1574193901579796591>' },
  }

const Cards: Deck = {
  '2R': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '2B': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '2R2': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '2B2': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '3R': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '3B': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '3R2': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '3B2': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '4R': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '4B': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '4R2': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '4B2': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '5R': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '5B': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '5R2': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '5B2': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '6R': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '6B': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '6R2': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '6B2': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '7R': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '7B': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '7R2': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '7B2': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '8R': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '8B': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '8R2': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '8B2': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '9R': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '9B': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '9R2': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '9B2': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '10R': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '10B': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '10R2': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '10B2': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '11R': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '11B': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '11R2': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '11B2': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '12R': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '12B': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '12R2': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '12B2': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '13R': { value: 10, name: 'King', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '13B': { value: 10, name: 'King', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '13R2': { value: 10, name: 'King', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '13B2': { value: 10, name: 'King', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '14R': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '14B': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
  '14R2': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '14B2': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
  //    DECK TWO
  '2_2R': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '2_2B': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '2_2R2': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '2_2B2': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '2_3R': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '2_3B': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '2_3R2': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '2_3B2': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '2_4R': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '2_4B': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '2_4R2': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '2_4B2': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '2_5R': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '2_5B': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '2_5R2': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '2_5B2': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '2_6R': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '2_6B': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '2_6R2': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '2_6B2': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '2_7R': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '2_7B': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '2_7R2': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '2_7B2': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '2_8R': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '2_8B': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '2_8R2': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '2_8B2': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '2_9R': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '2_9B': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '2_9R2': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '2_9B2': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '2_10R': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '2_10B': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '2_10R2': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '2_10B2': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '2_11R': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '2_11B': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '2_11R2': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '2_11B2': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '2_12R': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '2_12B': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '2_12R2': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '2_12B2': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '2_13R': { value: 10, name: 'King', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '2_13B': { value: 10, name: 'King', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '2_13R2': { value: 10, name: 'King', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '2_13B2': { value: 10, name: 'King', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '2_14R': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '2_14B': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
  '2_14R2': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '2_14B2': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
  //    DECK THREE
  '3_2R': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '3_2B': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '3_2R2': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '3_2B2': { value: 2, name: 'Two', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '3_3R': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '3_3B': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '3_3R2': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '3_3B2': { value: 3, name: 'Three', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '3_4R': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '3_4B': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '3_4R2': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '3_4B2': { value: 4, name: 'Four', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '3_5R': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '3_5B': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '3_5R2': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '3_5B2': { value: 5, name: 'Five', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '3_6R': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '3_6B': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '3_6R2': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '3_6B2': { value: 6, name: 'Six', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '3_7R': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '3_7B': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '3_7R2': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '3_7B2': { value: 7, name: 'Seven', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '3_8R': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '3_8B': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '3_8R2': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '3_8B2': { value: 8, name: 'Eight', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '3_9R': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '3_9B': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '3_9R2': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '3_9B2': { value: 9, name: 'Nine', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '3_10R': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '3_10B': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '3_10R2': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '3_10B2': { value: 10, name: 'Ten', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '3_11R': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '3_11B': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '3_11R2': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '3_11B2': { value: 10, name: 'Jack', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '3_12R': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '3_12B': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '3_12R2': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '3_12B2': { value: 10, name: 'Queen', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '3_13R': { value: 10, name: 'King', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '3_13B': { value: 10, name: 'King', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '3_13R2': { value: 10, name: 'King', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '3_13B2': { value: 10, name: 'King', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '3_14R': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '3_14B': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
  '3_14R2': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '3_14B2': { value: 11, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
};

const OneAce = { value: 1, name: 'Ace', rand: 0.0, emoji: '<:AB:1379241657492570233>' }; // Ace with value 1
const initialShoeSeed = crypto.randomBytes(32).toString('hex');
let communityDeck: Deck = shuffleDeck(initialShoeSeed);
currentShoe.seed = initialShoeSeed;
currentShoe.commitment = crypto
  .createHash('sha256')
  .update(JSON.stringify(Object.keys(communityDeck)))
  .digest('hex');
