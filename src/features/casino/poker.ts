import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Message,
} from 'discord.js';
import crypto from 'node:crypto';
import { OWNER_USER_ID, ROLES } from '../../lib/constants';
import { CasinoAccount, Croupier } from '../../lib/database/models';
import { sequelize } from '../../lib/database/connections';
import {
  registerCommandRestrictedThread,
  type GuildCommandInteraction,
  unregisterCommandRestrictedThread,
} from '../../lib/discord';
import { recordCasinoRound } from '../../lib/events';

interface Card {
  rank: number;
  suit: 'R' | 'B' | 'G' | 'U';
}

interface CardAsset {
  value: number;
  colour: string;
  rand: number;
  emoji: string;
}

interface PokerPlayer {
  id: string;
  name: string;
  stack: number;
  hole: Card[];
  folded: boolean;
  wentAllIn: boolean;
  wonHand: boolean;
  contribution: number;
  streetContribution: number;
  finalCredit?: number;
  netResult?: number;
}

interface PokerLobby {
  id: string;
  hostId: string;
  buyIn: number;
  players: PokerPlayer[];
  started: boolean;
  activePlayerId?: string;
  currentBet?: number;
  turnDeadline?: number;
  lobbyExpiresAt?: number;
  threadDeleteAt?: number;
  actionWindowOpen?: boolean;
  closed?: boolean;
  settled?: boolean;
  refunded?: boolean;
  refundPromise?: Promise<void>;
  history: string[];
}

const activePokerPlayers = new Set<string>();
const SUITS: Card['suit'][] = ['R', 'B', 'G', 'U'];
const RANK_NAMES = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SMALL_BLIND = 1;
const BIG_BLIND = 2;
const MAX_PLAYERS = 10;
const MAX_BUY_IN = 500;
const HIGH_STAKES_MAX_BUY_IN = 2500;
const TURN_TIME_MS = 60_000;
const LOBBY_TIMEOUT_MS = 2 * 60_000;
const THREAD_DELETE_DELAY_MS = 0.75 * 60_000;

export async function poker(interaction: GuildCommandInteraction) {
  await interaction.deferReply();
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'get-game-rules') {
    const rules = pokerRulesContainer();
    return interaction.editReply({ components: [rules], flags: MessageFlags.IsComponentsV2 });
  }

  if (subcommand !== 'play') return;

  const buyIn = interaction.options.getInteger('buy-in', true);
  if (buyIn < 20) return interaction.editReply({ content: 'The minimum Poker buy-in is 20 Casino Credits.' });
  if (interaction.user.id !== OWNER_USER_ID && buyIn % 5 !== 0) {
    return interaction.editReply({ content: 'Poker buy-ins must be in increments of 5 Casino Credits.' });
  }
  if (interaction.user.id !== OWNER_USER_ID) {
    const hasHighStakes = interaction.member.roles.cache.has(ROLES.HIGH_STAKES);
    const maxBuyIn = hasHighStakes ? HIGH_STAKES_MAX_BUY_IN : MAX_BUY_IN;
    if (buyIn > maxBuyIn) {
      return interaction.editReply({
        content: hasHighStakes
          ? `The maximum Poker buy-in for High Stakes players is ${HIGH_STAKES_MAX_BUY_IN} Casino Credits.`
          : `The maximum Poker buy-in is ${MAX_BUY_IN} Casino Credits. The High Stakes role raises the limit to ${HIGH_STAKES_MAX_BUY_IN}.`,
      });
    }
  }

  if (activePokerPlayers.has(interaction.user.id)) {
    return interaction.editReply({ content: 'You already have a Poker table or hand in progress.' });
  }
  activePokerPlayers.add(interaction.user.id);

  const lobby: PokerLobby = {
    id: `poker_${crypto.randomUUID().slice(0, 8)}`,
    hostId: interaction.user.id,
    buyIn,
    players: [{
      id: interaction.user.id,
      name: interaction.member.nickname || interaction.member.displayName,
      stack: buyIn,
      hole: [],
      folded: false,
      wentAllIn: false,
      wonHand: false,
      contribution: 0,
      streetContribution: 0,
    }],
    started: false,
    currentBet: 0,
    actionWindowOpen: false,
    history: [],
  };
  lobby.lobbyExpiresAt = Date.now() + LOBBY_TIMEOUT_MS;

  let charged = false;
  try {
    charged = await changePokerCredit(interaction.user.id, -buyIn);
    if (!charged) {
      activePokerPlayers.delete(interaction.user.id);
      return interaction.editReply({ content: 'You do not have enough Casino Credits for that buy-in.' });
    }

    const join = new ButtonBuilder().setCustomId(`${lobby.id}:join`).setLabel('Join Table').setStyle(ButtonStyle.Success);
    const start = new ButtonBuilder().setCustomId(`${lobby.id}:start`).setLabel('Start Hand').setStyle(ButtonStyle.Primary);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(join, start);
    const message = await interaction.editReply({
      components: [lobbyContainer(lobby, row)],
      flags: MessageFlags.IsComponentsV2,
    });

    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: Math.max(0, lobby.lobbyExpiresAt - Date.now()),
    });

    collector.on('collect', async (button) => {
      await handleLobbyButton(button, lobby, interaction, collector, message).catch(async (error) => {
        console.error('Poker lobby action failed', error);
        if (!button.replied && !button.deferred) {
          await button.reply({
            content: 'The Poker action could not be completed. Please try again or contact an administrator.',
            flags: MessageFlags.Ephemeral,
          }).catch((replyError: unknown) => console.error('Failed to acknowledge Poker lobby error', replyError));
        }
      });
    });

    collector.on('end', async (_collected, reason) => {
      if (!lobby.started) {
        lobby.closed = true;
        try {
          await refundLobby(lobby);
          await interaction.editReply({
            components: [
              new ContainerBuilder()
                .setAccentColor(0x1a8348)
                .addTextDisplayComponents(
                  new TextDisplayBuilder().setContent(
                    reason === 'started' ? '## Poker hand started.' : '## The Poker table closed; buy-ins were refunded.',
                  ),
                ),
            ],
            flags: MessageFlags.IsComponentsV2,
          });
        } catch (error) {
          console.error('Failed to refund closed Poker lobby', error);
          await interaction.editReply({
            components: [pokerCancelledContainer('The Poker table closed, but refunds could not be completed. Please contact an administrator.')],
            flags: MessageFlags.IsComponentsV2,
          }).catch((editError: unknown) => console.error('Failed to show Poker refund error', editError));
        }
      }
    });
  } catch (error) {
    if (charged) {
      await refundLobby(lobby).catch((refundError: unknown) => {
        console.error('Failed to refund Poker buy-in after lobby creation error', refundError);
      });
    } else {
      activePokerPlayers.delete(interaction.user.id);
    }
    throw error;
  }
}

async function handleLobbyButton(
  button: ButtonInteraction<'cached'>,
  lobby: PokerLobby,
  interaction: GuildCommandInteraction,
  collector: { stop: (reason?: string) => void },
  message: Message,
) {
  if (!button.member.roles.cache.has(ROLES.EL)) {
    return button.reply({ content: 'Only EL members can join the Poker table.', flags: MessageFlags.Ephemeral });
  }

  if (button.customId === `${lobby.id}:join`) {
    if (lobby.started || lobby.closed) return button.reply({ content: 'This table is no longer accepting players.', flags: MessageFlags.Ephemeral });
    if (lobby.players.some((player) => player.id === button.user.id)) {
      return button.reply({ content: 'You are already seated at this table.', flags: MessageFlags.Ephemeral });
    }
    if (lobby.players.length >= MAX_PLAYERS) return button.reply({ content: 'This Poker table is full.', flags: MessageFlags.Ephemeral });
    if (activePokerPlayers.has(button.user.id)) {
      return button.reply({ content: 'You already have a Poker table or hand in progress.', flags: MessageFlags.Ephemeral });
    }

    activePokerPlayers.add(button.user.id);
    let charged = false;
    try {
      charged = await changePokerCredit(button.user.id, -lobby.buyIn);
      if (!charged) {
        activePokerPlayers.delete(button.user.id);
        return button.reply({ content: 'You do not have enough Casino Credits for this buy-in.', flags: MessageFlags.Ephemeral });
      }
      if (lobby.started || lobby.closed || lobby.players.some((player) => player.id === button.user.id) || lobby.players.length >= MAX_PLAYERS) {
        await changePokerCredit(button.user.id, lobby.buyIn);
        charged = false;
        activePokerPlayers.delete(button.user.id);
        const messageText = lobby.started || lobby.closed
          ? 'This table is no longer accepting players.'
          : lobby.players.some((player) => player.id === button.user.id)
            ? 'You are already seated at this table.'
            : 'This Poker table is full.';
        return button.reply({ content: messageText, flags: MessageFlags.Ephemeral });
      }

      lobby.players.push({
        id: button.user.id,
        name: button.member.nickname || button.member.displayName,
        stack: lobby.buyIn,
        hole: [],
        folded: false,
        wentAllIn: false,
        wonHand: false,
        contribution: 0,
        streetContribution: 0,
      });
      charged = false;
      await button.update({
        components: [lobbyContainer(
          lobby,
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`${lobby.id}:join`).setLabel('Join Table').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`${lobby.id}:start`).setLabel('Start Hand').setStyle(ButtonStyle.Primary),
          ),
        )],
        flags: MessageFlags.IsComponentsV2,
      });
    } catch (error) {
      if (charged) {
        await changePokerCredit(button.user.id, lobby.buyIn).catch((refundError: unknown) => {
          console.error(`Failed to refund Poker buy-in for ${button.user.id}`, refundError);
        });
        activePokerPlayers.delete(button.user.id);
      }
      throw error;
    }
    return;
  }

  if (button.customId === `${lobby.id}:start`) {
    if (button.user.id !== lobby.hostId) {
      return button.reply({ content: 'Only the table host can start the hand.', flags: MessageFlags.Ephemeral });
    }
    if (lobby.started || lobby.closed) {
      return button.reply({ content: 'This Poker table is already closed.', flags: MessageFlags.Ephemeral });
    }
    if (lobby.players.length < 2) return button.reply({ content: 'Poker requires at least two players.', flags: MessageFlags.Ephemeral });

    lobby.started = true;
    lobby.closed = true;
    lobby.actionWindowOpen = false;
    collector.stop('started');

    let thread: Awaited<ReturnType<Message['startThread']>> | undefined;
    try {
      await button.update({
        components: [lobbyContainer(lobby)],
        flags: MessageFlags.IsComponentsV2,
      });
      thread = await message.startThread({
        name: `Poker Table ${lobby.id.slice(-4).toUpperCase()}`,
        autoArchiveDuration: 60,
        reason: 'Temporary Texas Hold Em table',
      });
      registerCommandRestrictedThread(thread.id);
      const tableMessage = await thread.send({
        components: [handContainer(lobby, [], 0, 'Dealing the hand', tableActionRow(lobby))],
        flags: MessageFlags.IsComponentsV2,
      });
      await runPokerHand(interaction, lobby, tableMessage);
      await message.edit({
        components: [pokerResultsContainer(lobby)],
        flags: MessageFlags.IsComponentsV2,
      });
      schedulePokerThreadDeletion(thread, lobby);
    } catch (error) {
      console.error('Failed to start or complete Poker hand', error);
      if (!lobby.settled) {
        try {
          await refundLobby(lobby);
          await message.edit({
            components: [pokerCancelledContainer('The Poker hand could not be completed; all buy-ins were refunded.')],
            flags: MessageFlags.IsComponentsV2,
          });
        } catch (refundError) {
          console.error('Failed to refund Poker players after hand failure', refundError);
          await message.edit({
            components: [pokerCancelledContainer('The Poker hand could not be completed and refunds could not be confirmed. Please contact an administrator.')],
            flags: MessageFlags.IsComponentsV2,
          }).catch((editError: unknown) => console.error('Failed to show Poker refund error', editError));
        }
      }
      if (thread) {
        if (lobby.settled) {
          schedulePokerThreadDeletion(thread, lobby);
        } else {
          unregisterCommandRestrictedThread(thread.id);
          await thread.delete('Poker hand failed before settlement').catch((deleteError: unknown) => {
            console.error('Failed to delete cancelled Poker thread', deleteError);
          });
        }
      }
    }
  }
}

function schedulePokerThreadDeletion(thread: Awaited<ReturnType<Message['startThread']>>, lobby: PokerLobby) {
  const remainingDeleteDelay = Math.max(0, (lobby.threadDeleteAt ?? Date.now()) - Date.now());
  setTimeout(() => {
    thread.delete('Poker table game ended').then(
      () => unregisterCommandRestrictedThread(thread.id),
      (error) => console.error('Failed to delete completed Poker thread', error),
    );
  }, remainingDeleteDelay).unref();
}

function pokerCancelledContainer(message: string) {
  return new ContainerBuilder()
    .setAccentColor(0x1a8348)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## Poker table closed\n${message}`));
}

function pokerRulesContainer() {
  const container = new ContainerBuilder()
    .setAccentColor(0x1a8348)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("# TEXAS HOLD'EM GAME RULES"),
      new TextDisplayBuilder().setContent(
        '**Objective**\nMake the best five-card hand using each player\'s two hole cards and five community cards.',
      ),
      new TextDisplayBuilder().setContent(
        `**Lobby**\nThe host opens a table for 2–${MAX_PLAYERS} players. Players join for the same buy-in and the host starts.`,
      ),
      new TextDisplayBuilder().setContent(
        '**Actions**\nChoose Fold, Check/Call, Raise, or All-In. Raises must meet the current minimum raise, which starts at 10 Credits and increases after a full raise. You have 60 seconds per action; no action folds the hand.',
      ),
      new TextDisplayBuilder().setContent(
        '**Betting Rounds**\nThe hand has pre-flop, flop, turn, and river betting rounds. The blinds are 1/2 Credits.',
      ),
      new TextDisplayBuilder().setContent(
        '**Hand Rankings**\nStraight Flush, Four of a Kind, Full House, Flush, Straight, Three of a Kind, Two Pair, One Pair, High Card.',
      ),
      new TextDisplayBuilder().setContent(
        '**Payout**\nThe pot goes to the last remaining player or is split between tied winning hands.',
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('-# E&L | Casino - Steel Hearts, Work Never Ends'),
    );
  return container;
}

function lobbyContainer(lobby: PokerLobby, row?: ActionRowBuilder<ButtonBuilder>) {
  const container = new ContainerBuilder()
    .setAccentColor(0x1a8348)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## TEXAS HOLD'EM | Lobby"),
      new TextDisplayBuilder().setContent(
        lobby.players.map((player, index) =>
          `${index + 1}. <@${player.id}> — ${player.stack} Credits${index === 0 ? ' (Host)' : ''}`,
        ).join('\n') || 'No players',
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**Buy-In:** ${lobby.buyIn} Credits  •  **Blinds:** ${SMALL_BLIND}/${BIG_BLIND}  •  **Seats:** ${lobby.players.length}/${MAX_PLAYERS}`),
      new TextDisplayBuilder().setContent(
        lobby.started
          ? '-# The lobby is closed; the hand has started.'
          : `-# Lobby closes <t:${Math.floor((lobby.lobbyExpiresAt ?? Date.now()) / 1000)}:R>.`,
      ),
    );
  if (row) container.addActionRowComponents(row);
  return container;
}

function pokerResultsContainer(lobby: PokerLobby) {
  const results = lobby.players.map((player) => {
    const netResult = player.netResult ?? 0;
    if (player.wonHand) {
      return `<@${player.id}> — 🏆 Winner (${formatNetResult(netResult)})`;
    }
    if (netResult < 0) return `<@${player.id}> — Lost ${Math.abs(netResult)} Credits`;
    if (netResult > 0) return `<@${player.id}> — Won ${netResult} Credits`;
    return `<@${player.id}> — Broke even`;
  });
  return new ContainerBuilder()
    .setAccentColor(0x1a8348)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('## Poker Results'),
      new TextDisplayBuilder().setContent(results.join('\n')),
    );
}

async function runPokerHand(_interaction: GuildCommandInteraction, lobby: PokerLobby, tableMessage: Message) {
  const deck = createDeck();
  const community: Card[] = [];
  let pot = 0;

  lobby.players.forEach((player) => {
    player.hole = [deck.pop()!, deck.pop()!];
    player.folded = false;
    player.contribution = 0;
    player.streetContribution = 0;
  });

  let dealerIndex = 0;
  const active = () => lobby.players.filter((player) => !player.folded);

  const postBlind = (player: PokerPlayer, amount: number, blindName: string) => {
    const paid = Math.min(player.stack, amount);
    player.stack -= paid;
    player.contribution += paid;
    player.streetContribution += paid;
    pot += paid;
    addPokerHistory(lobby, `${player.name} posts ${blindName} (${paid} Credits)`);
  };

  postBlind(lobby.players[(dealerIndex + 1) % lobby.players.length], SMALL_BLIND, 'small blind');
  postBlind(lobby.players[(dealerIndex + 2) % lobby.players.length], BIG_BLIND, 'big blind');

  const streets: { name: string; deal: number }[] = [
    { name: 'Pre-Flop', deal: 0 },
    { name: 'Flop', deal: 3 },
    { name: 'Turn', deal: 1 },
    { name: 'River', deal: 1 },
  ];

  for (const street of streets) {
    lobby.actionWindowOpen = false;
    if (street.name !== 'Pre-Flop') {
      lobby.players.forEach((player) => (player.streetContribution = 0));
    }
    for (let i = 0; i < street.deal; i++) community.push(deck.pop()!);
    if (street.deal > 0) addPokerHistory(lobby, `${street.name}: ${formatCards(community)}`);
    lobby.activePlayerId = undefined;
    lobby.currentBet = street.name === 'Pre-Flop'
      ? Math.max(...lobby.players.map((player) => player.streetContribution))
      : 0;
    await tableMessage.edit({
      components: [
        handContainer(
          lobby,
          community,
          pot,
          street.deal === 0 ? `${street.name} | The blinds are posted.` : street.name,
          tableActionRow(lobby),
        ),
      ],
      flags: MessageFlags.IsComponentsV2,
    });

    let currentBet = lobby.currentBet ?? 0;
    let minRaise = BIG_BLIND;
    const playersAtStart = active();
    if (playersAtStart.length <= 1) break;

    let currentIndex = street.name === 'Pre-Flop'
      ? (dealerIndex + 3) % lobby.players.length
      : (dealerIndex + 1) % lobby.players.length;
    let pendingActions = new Set(active().filter((player) => player.stack > 0).map((player) => player.id));
    let raiseRights = new Set(pendingActions);

    while (pendingActions.size > 0 && active().length > 1) {
      const nextPlayerIndex = lobby.players.findIndex(
        (player, index) => index >= currentIndex && pendingActions.has(player.id),
      );
      currentIndex = nextPlayerIndex >= 0
        ? nextPlayerIndex
        : lobby.players.findIndex((player) => pendingActions.has(player.id));
      const player = lobby.players[currentIndex];
      if (!player) break;
      const canRaise = raiseRights.has(player.id) &&
        active().some((other) => other.id !== player.id && other.stack > 0);
      pendingActions.delete(player.id);
      raiseRights.delete(player.id);

      if (player.folded || player.stack === 0) {
        currentIndex = (currentIndex + 1) % lobby.players.length;
        continue;
      }

      lobby.activePlayerId = player.id;
      lobby.actionWindowOpen = true;
      lobby.turnDeadline = Date.now() + TURN_TIME_MS;
      lobby.currentBet = currentBet;
      await tableMessage.edit({
        components: [handContainer(
          lobby,
          community,
          pot,
          `${street.name} | ${player.name} to act`,
          tableActionRow(lobby, canRaise),
        )],
        flags: MessageFlags.IsComponentsV2,
      });
      const action = await askForAction(
        tableMessage,
        player,
        lobby,
        community,
        pot,
        currentBet,
        minRaise,
        canRaise,
      );
      const previousBet = currentBet;
      let paid = 0;
      if (action.type === 'fold') {
        player.folded = true;
      } else if (action.type === 'all-in') {
        player.wentAllIn = true;
        paid = player.stack;
        player.stack = 0;
        player.contribution += paid;
        player.streetContribution += paid;
        pot += paid;
        if (player.streetContribution > currentBet) {
          currentBet = player.streetContribution;
        }
      } else if (action.type === 'raise') {
        const target = currentBet + action.amount;
        paid = Math.min(player.stack, Math.max(0, target - player.streetContribution));
        player.stack -= paid;
        player.contribution += paid;
        player.streetContribution += paid;
        pot += paid;
        currentBet = player.streetContribution;
      } else {
        paid = Math.min(player.stack, Math.max(0, currentBet - player.streetContribution));
        player.stack -= paid;
        player.contribution += paid;
        player.streetContribution += paid;
        pot += paid;
      }

      if (player.stack === 0 && action.type !== 'fold') player.wentAllIn = true;
      if (currentBet > previousBet) {
        const raiseIncrement = currentBet - previousBet;
        const isFullRaise = raiseIncrement >= minRaise;
        if (isFullRaise) {
          minRaise = raiseIncrement;
          raiseRights = new Set(
            active().filter((other) => other.stack > 0 && other.id !== player.id).map((other) => other.id),
          );
        }
        pendingActions = new Set(
          active().filter((other) => other.stack > 0 && other.id !== player.id).map((other) => other.id),
        );
      }
      addPokerHistory(
        lobby,
        action.type === 'raise'
          ? `${player.name} raised by ${action.amount} Credits (paid ${paid} Credits)`
          : `${action.label}${paid > 0 ? ` (paid ${paid} Credits)` : ''}`,
      );

      lobby.activePlayerId = undefined;
      lobby.actionWindowOpen = false;
      lobby.turnDeadline = undefined;
      lobby.currentBet = currentBet;
      await tableMessage.edit({
        components: [handContainer(lobby, community, pot, `${street.name} | ${action.label}`, tableActionRow(lobby))],
        flags: MessageFlags.IsComponentsV2,
      });
      currentIndex = (currentIndex + 1) % lobby.players.length;
    }

    if (active().length <= 1) break;
  }

  const result = await showdown(lobby, community, pot);
  addPokerHistory(lobby, result);
  await settlePokerLobby(lobby);
  lobby.players.forEach((player) => activePokerPlayers.delete(player.id));
  lobby.threadDeleteAt = Date.now() + THREAD_DELETE_DELAY_MS;
  await tableMessage.edit({
    components: [handContainer(lobby, community, pot, `${result}`)],
    flags: MessageFlags.IsComponentsV2,
  });
}

async function askForAction(
  tableMessage: Message,
  player: PokerPlayer,
  lobby: PokerLobby,
  community: Card[],
  pot: number,
  currentBet: number,
  minRaise: number,
  canRaise: boolean,
): Promise<
  | { type: 'fold' | 'call' | 'all-in'; label: string }
  | { type: 'raise'; label: string; amount: number }
> {
  const remainingTurnTime = () => Math.max(0, (lobby.turnDeadline ?? Date.now()) - Date.now());
  const collector = tableMessage.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: Math.max(1, remainingTurnTime()),
  });

  return new Promise((resolve) => {
    let actionPending = false;
    let turnFinished = false;
    collector.on('collect', (selected) => {
      void (async () => {
        if (!selected.customId.startsWith(`${lobby.id}:`)) return;
        const seated = lobby.players.find((seat) => seat.id === selected.user.id);

        if (selected.customId === `${lobby.id}:hand`) {
          if (!seated) {
            await selected.reply({ content: 'You are not seated at this table.', flags: MessageFlags.Ephemeral });
          } else {
            const bestHand = community.length
              ? `\nBest hand: ${describeHand(evaluateHand([...seated.hole, ...community]))}`
              : '\nBest hand: Waiting for the flop';
            await selected.reply({
              content: `Your hand:\n${formatDisplayCards(seated.hole)}${bestHand}\nCall: ${Math.max(0, currentBet - seated.streetContribution)} Credits`,
              flags: MessageFlags.Ephemeral,
            });
          }
          return;
        }

        if (!lobby.actionWindowOpen || lobby.activePlayerId !== player.id || selected.user.id !== player.id) {
          await selected.reply({ content: `It is <@${player.id}>'s turn.`, flags: MessageFlags.Ephemeral });
          return;
        }
        if (actionPending) {
          await selected.reply({ content: 'Your previous action is still being processed.', flags: MessageFlags.Ephemeral });
          return;
        }

        if (selected.customId === `${lobby.id}:raise`) {
          if (!canRaise) {
            await selected.reply({
              content: 'Betting has not been reopened for you. You may call or fold.',
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          const callAmount = Math.max(0, currentBet - player.streetContribution);
          const maxRaise = player.stack - callAmount;
          if (maxRaise < minRaise) {
            await selected.reply({
              content: `You need at least ${callAmount + minRaise} Credits to call and raise. Use All-In instead.`,
              flags: MessageFlags.Ephemeral,
            });
            return;
          }

          actionPending = true;
          const raiseModalId = `${lobby.id}:raise_submit:${crypto.randomUUID()}`;
          const modal = new ModalBuilder()
            .setCustomId(raiseModalId)
            .setTitle('Raise the current bet')
            .addComponents(
              new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                  .setCustomId('raise_amount')
                  .setLabel('Raise by (credits)')
                  .setStyle(TextInputStyle.Short)
                  .setPlaceholder(`Min: ${minRaise} | Max: ${maxRaise}`)
                  .setMinLength(1)
                  .setMaxLength(String(maxRaise).length)
                  .setRequired(true),
              ),
            );
          await selected.showModal(modal);
          collector.resetTimer({ time: Math.max(1, remainingTurnTime()) });
          actionPending = false;

          let submitted;
          try {
            submitted = await selected.awaitModalSubmit({
              time: Math.max(1, remainingTurnTime()),
              filter: (modalInteraction) =>
                modalInteraction.user.id === player.id &&
                modalInteraction.customId === raiseModalId,
            });
          } catch {
            actionPending = false;
            return;
          }

          if (turnFinished || actionPending) {
            await submitted.reply({
              content: turnFinished
                ? 'Your turn has ended. This raise was not applied.'
                : 'Your previous action is still being processed.',
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          actionPending = true;

          const rawAmount = submitted.fields.getTextInputValue('raise_amount').trim();
          const amount = /^\d+$/.test(rawAmount) ? Number(rawAmount) : Number.NaN;
          if (!Number.isSafeInteger(amount) || amount < minRaise || amount > maxRaise) {
            actionPending = false;
            collector.resetTimer({ time: Math.max(1, remainingTurnTime()) });
            void submitted.reply({
              content: `Enter a whole-number raise between ${minRaise} and ${maxRaise} Credits. Your turn is still active.`,
              flags: MessageFlags.Ephemeral,
            }).catch((error: unknown) => console.error('Failed to send Poker raise validation', error));
            return;
          }

          const acknowledgement = submitted.deferReply({ flags: MessageFlags.Ephemeral });
          collector.stop('acted');
          resolve({ type: 'raise', amount, label: `${player.name} raised by ${amount}` });
          void acknowledgement
            .then(() => submitted.editReply(`Raise by ${amount} Credits received. Updating the table...`))
            .catch((error: unknown) => console.error('Failed to acknowledge Poker raise', error));
          return;
        }

        if (
          selected.customId === `${lobby.id}:allin` &&
          !canRaise &&
          player.stack > Math.max(0, currentBet - player.streetContribution)
        ) {
          await selected.reply({
            content: 'Betting has not been reopened for you. You may call or fold.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        let action: { type: 'fold' | 'call' | 'all-in'; label: string } | null = null;
        if (selected.customId === `${lobby.id}:fold`) {
          action = { type: 'fold', label: `${player.name} folded` };
        } else if (selected.customId === `${lobby.id}:allin`) {
          action = { type: 'all-in', label: `${player.name} went all-in` };
        } else if (selected.customId === `${lobby.id}:call`) {
          action = {
            type: 'call',
            label: `${player.name} ${player.streetContribution < currentBet ? 'called' : 'checked'}`,
          };
        }
        if (!action) {
          await selected.reply({ content: 'That action is not available.', flags: MessageFlags.Ephemeral });
          return;
        }

        actionPending = true;
        const acknowledgement = selected.deferReply({ flags: MessageFlags.Ephemeral });
        collector.stop('acted');
        resolve(action);
        void acknowledgement
          .then(() => selected.editReply(`${action.label}. Updating the table...`))
          .catch((error: unknown) => console.error('Failed to acknowledge Poker action', error));
      })().catch(async (error: unknown) => {
        console.error('Failed to process Poker action', error);
        actionPending = false;
        if (!selected.replied && !selected.deferred) {
          await selected.reply({
            content: 'The action could not be processed. Please try again.',
            flags: MessageFlags.Ephemeral,
          }).catch((replyError: unknown) => console.error('Failed to acknowledge Poker action', replyError));
        }
      });
    });

    collector.once('end', (_collected, reason) => {
      turnFinished = true;
      if (reason !== 'acted') {
        player.folded = true;
        resolve({ type: 'fold', label: `${player.name} timed out and folded` });
      }
    });
  });
}

async function showdown(lobby: PokerLobby, community: Card[], pot: number): Promise<string> {
  const remaining = lobby.players.filter((player) => !player.folded);
  lobby.activePlayerId = undefined;
  lobby.currentBet = 0;
  lobby.turnDeadline = undefined;
  lobby.actionWindowOpen = false;
  const contributedPot = lobby.players.reduce((total, player) => total + player.contribution, 0);
  if (contributedPot !== pot) {
    throw new Error(`Poker pot mismatch: tracked ${pot} Credits, contributions total ${contributedPot} Credits.`);
  }
  if (remaining.length === 1) {
    remaining[0].stack += pot;
    remaining[0].wonHand = true;
    return `${remaining[0].name} wins the pot — everyone else folded`;
  }

  let best: number[] | null = null;
  let winners: PokerPlayer[] = [];
  for (const player of remaining) {
    const score = evaluateHand([...player.hole, ...community]);
    if (!best || compareScores(score, best) > 0) {
      best = score;
      winners = [player];
    } else if (compareScores(score, best) === 0) {
      winners.push(player);
    }
  }

  const share = Math.floor(pot / winners.length);
  let remainder = pot - share * winners.length;
  for (const winner of winners) {
    winner.wonHand = true;
    winner.stack += share;
    if (remainder > 0) {
      winner.stack++;
      remainder--;
    }
  }

  const names = winners.map((player) => player.name).join(', ');
  return `${names} win${winners.length === 1 ? 's' : ''} ${share * winners.length} Credits`;
}

async function settlePokerLobby(lobby: PokerLobby) {
  let croupierNet = 0;
  await sequelize.transaction(async (transaction) => {
    const [croupier] = await Croupier.findOrCreate({
      where: { croupierId: 'POKER_CROUPIER' },
      transaction,
    });
    for (const player of lobby.players) {
      const [account] = await CasinoAccount.findOrCreate({
        where: { userId: player.id },
        transaction,
      });
      await account.reload({ transaction, lock: transaction.LOCK.UPDATE });
      account.credit += player.stack;
      account.totalStaked += lobby.buyIn;
      const profit = player.stack - lobby.buyIn;
      if (profit >= 0) {
        account.totalWon += profit;
        croupierNet -= profit;
      } else {
        account.totalLost += lobby.buyIn - player.stack;
        croupierNet += lobby.buyIn - player.stack;
      }
      account.balance = account.totalWon - account.totalLost;
      await account.save({ transaction });
      player.finalCredit = account.credit;
      player.netResult = profit;
    }
    await croupier.increment('communityPot', { by: croupierNet, transaction });
  });
  lobby.settled = true;
  for (const player of lobby.players) {
    void recordCasinoRound(player.id, 'poker', lobby.buyIn, player.stack, {
      result: (player.netResult ?? 0) > 0 ? 'win' : (player.netResult ?? 0) === 0 ? 'push' : 'loss',
    });
  }
}

async function refundLobby(lobby: PokerLobby) {
  if (lobby.refunded) return;
  if (lobby.refundPromise) return lobby.refundPromise;
  lobby.refundPromise = sequelize.transaction(async (transaction) => {
    for (const player of lobby.players) {
      const [account] = await CasinoAccount.findOrCreate({
        where: { userId: player.id },
        transaction,
      });
      await account.reload({ transaction, lock: transaction.LOCK.UPDATE });
      account.credit += lobby.buyIn;
      await account.save({ transaction });
    }
  });
  try {
    await lobby.refundPromise;
    lobby.refunded = true;
  } finally {
    lobby.players.forEach((player) => activePokerPlayers.delete(player.id));
    lobby.refundPromise = undefined;
  }
}

async function changePokerCredit(userId: string, amount: number): Promise<boolean> {
  return sequelize.transaction(async (transaction) => {
    const [account] = await CasinoAccount.findOrCreate({ where: { userId }, transaction });
    await account.reload({ transaction, lock: transaction.LOCK.UPDATE });
    if (amount < 0 && account.credit < -amount) return false;
    account.credit += amount;
    await account.save({ transaction });
    return true;
  });
}

function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (let rank = 2; rank <= 14; rank++) deck.push({ rank, suit });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const random = crypto.randomBytes(4).readUInt32BE(0);
    const j = random % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function formatCards(cards: Card[]) {
  return cards.map((card) => Cards[`${card.rank}${card.suit}`].emoji).join(' ');
}

function formatDisplayCards(cards: Card[]) {
  return `# ${cards.map((card) => Cards[`${card.rank}${card.suit}`].emoji).join('')}`;
}

function handContainer(
  lobby: PokerLobby,
  community: Card[],
  pot: number,
  status: string,
  row?: ActionRowBuilder<ButtonBuilder>,
) {
  const playerLines = lobby.players.map((player) => {
    const isActing = lobby.activePlayerId === player.id;
    const turnTimer = isActing && lobby.turnDeadline
      ? ` (ACTING • ⏳ <t:${Math.floor(lobby.turnDeadline / 1000)}:R>)`
      : '';
    const finalBalance = player.finalCredit === undefined
      ? ''
      : ` — Balance: ${player.finalCredit} Credits (${formatNetResult(player.netResult ?? 0)})`;
    const roundBet = player.finalCredit === undefined
      ? ` • Bet: ${player.streetContribution} Credits`
      : '';
    const currentStack = player.finalCredit === undefined
      ? player.folded
        ? 'Folded'
        : player.stack === 0
          ? 'All-In'
          : `${player.stack} Credits remaining`
      : finalPlayerStatus(player);
    return `${isActing ? '▶️ ' : ''}<@${player.id}> — ${currentStack}${roundBet}${turnTimer}${finalBalance}`;
  });

  const container = new ContainerBuilder()
    .setAccentColor(0x1a8348)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## TEXAS HOLD'EM"),
      new TextDisplayBuilder().setContent(
        `**Status:** ${status}\n**Community:**\n${community.length ? formatDisplayCards(community) : 'Waiting for deal'}\n**Pot:** ${pot} Credits`,
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(playerLines.join('\n')),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('### Recent actions (last 10)'),
      new TextDisplayBuilder().setContent(
        lobby.history.length ? lobby.history.map((action) => `• ${action}`).join('\n') : 'No actions yet.',
      ),
    );
  if (lobby.threadDeleteAt) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`-# Poker thread deletes <t:${Math.floor(lobby.threadDeleteAt / 1000)}:R>.`),
    );
  }
  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('-# E&L | Casino - Steel Hearts, Work Never Ends'),
    );
  if (row) container.addActionRowComponents(row);
  return container;
}

function addPokerHistory(lobby: PokerLobby, action: string) {
  lobby.history.push(action);
  if (lobby.history.length > 10) lobby.history.splice(0, lobby.history.length - 10);
}

function formatNetResult(netResult: number) {
  if (netResult > 0) return `+${netResult} Credits`;
  if (netResult < 0) return `-${Math.abs(netResult)} Credits`;
  return '±0 Credits';
}

function finalPlayerStatus(player: PokerPlayer) {
  if (player.folded) return 'Folded';
  if (player.stack === 0) return player.wentAllIn ? 'Busted (All-In)' : 'Busted';
  if ((player.netResult ?? 0) > 0) return player.wentAllIn ? 'Won (All-In)' : 'Won';
  if (player.wentAllIn) return 'All-In';
  return (player.netResult ?? 0) === 0 ? 'Pushed' : 'Lost';
}

function tableActionRow(lobby: PokerLobby, canRaise = true) {
  const active = lobby.players.find((player) => player.id === lobby.activePlayerId);
  const currentBet = lobby.currentBet ?? 0;
  const callAmount = active ? Math.max(0, currentBet - active.streetContribution) : 0;
  const actionEnabled = Boolean(active && !active.folded && active.stack > 0 && lobby.actionWindowOpen);
  const call = new ButtonBuilder()
    .setCustomId(`${lobby.id}:call`)
    .setLabel(callAmount > 0 ? `Call ${callAmount}` : 'Check')
    .setStyle(ButtonStyle.Primary)
    .setDisabled(!actionEnabled);
  const allInWouldRaise = Boolean(active && active.stack > callAmount);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${lobby.id}:fold`).setLabel('Fold').setStyle(ButtonStyle.Danger).setDisabled(!actionEnabled),
    call,
    new ButtonBuilder().setCustomId(`${lobby.id}:raise`).setLabel(`Raise`).setStyle(ButtonStyle.Success).setDisabled(!actionEnabled || !canRaise),
    new ButtonBuilder()
      .setCustomId(`${lobby.id}:allin`)
      .setLabel('All-In')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!actionEnabled || (!canRaise && allInWouldRaise)),
    new ButtonBuilder()
      .setCustomId(`${lobby.id}:hand`)
      .setLabel('My Hand')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!lobby.actionWindowOpen),
  );
}

function evaluateHand(cards: Card[]): number[] {
  let best: number[] = [];
  const suits = SUITS;
  for (let a = 0; a < cards.length - 4; a++) {
    for (let b = a + 1; b < cards.length - 3; b++) {
      for (let c = b + 1; c < cards.length - 2; c++) {
        for (let d = c + 1; d < cards.length - 1; d++) {
          for (let e = d + 1; e < cards.length; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            const score = scoreFive(five);
            if (compareScores(score, best) > 0) best = score;
          }
        }
      }
    }
  }
  return best;
  void suits;
}

function scoreFive(cards: Card[]): number[] {
  const ranks = cards.map((card) => card.rank).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) || 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = cards.every((card) => card.suit === cards[0].suit);

  const unique = [...new Set(ranks)].sort((a, b) => b - a);
  let straight = 0;
  if (unique.length === 5) {
    if (unique[0] - unique[4] === 4) straight = unique[0];
    if (unique.join(',') === '14,5,4,3,2') straight = 5;
  }

  if (flush && straight) return [8, straight];
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0]];
  if (flush) return [5, ...ranks];
  if (straight) return [4, straight];
  if (groups[0][1] === 3) return [3, groups[0][0], ...groups.slice(1).map((group) => group[0]).sort((a, b) => b - a)];
  if (groups[0][1] === 2 && groups[1][1] === 2) {
    const pairs = groups.slice(0, 2).map((group) => group[0]).sort((a, b) => b - a);
    const kicker = groups.find((group) => group[1] === 1)![0];
    return [2, ...pairs, kicker];
  }
  if (groups[0][1] === 2) return [1, groups[0][0], ...groups.slice(1).map((group) => group[0]).sort((a, b) => b - a)];
  return [0, ...ranks];
}

function describeHand(score: number[]): string {
  const names = ['High Card', 'One Pair', 'Two Pair', 'Three of a Kind', 'Straight', 'Flush', 'Full House', 'Four of a Kind', 'Straight Flush'];
  const name = names[score[0] ?? 0] ?? 'High Card';
  if (score[0] === 0) return `${name}, ${RANK_NAMES[score[1] ?? 0]}`;
  if (score[0] === 1 || score[0] === 3 || score[0] === 7) {
    return `${name}, ${RANK_NAMES[score[1] ?? 0]}`;
  }
  if (score[0] === 2) {
    return `${name}, ${RANK_NAMES[score[1] ?? 0]} and ${RANK_NAMES[score[2] ?? 0]}`;
  }
  if (score[0] === 4 || score[0] === 8) {
    return `${name}, ${RANK_NAMES[score[1] ?? 0]} high`;
  }
  if (score[0] === 6) {
    return `${name}, ${RANK_NAMES[score[1] ?? 0]} over ${RANK_NAMES[score[2] ?? 0]}`;
  }
  return name;
}

function compareScores(a: number[], b: number[]) {
  if (b.length === 0) return 1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}


const Cards: Record<string, CardAsset> = {
  '2R': { value: 2, colour: 'Red', rand: 0.0, emoji: '<:2R:1379228679263096883>' },
  '2B': { value: 2, colour: 'Black', rand: 0.0, emoji: '<:2B:1379228869617389669>' },
  '2G': { value: 2, colour: 'Green', rand: 0.0, emoji: '<:2G:1574583124795330661>' },
  '2U': { value: 2, colour: 'Blue', rand: 0.0, emoji: '<:2U:1574583121699938304>' },
  '3R': { value: 3, colour: 'Red', rand: 0.0, emoji: '<:3R:1379228932003467285>' },
  '3B': { value: 3, colour: 'Black', rand: 0.0, emoji: '<:3B:1379228906175074436>' },
  '3G': { value: 3, colour: 'Green', rand: 0.0, emoji: '<:3G:1574583128243044434>' },
  '3U': { value: 3, colour: 'Blue', rand: 0.0, emoji: '<:3U:1574583126720512000>' },
  '4R': { value: 4, colour: 'Red', rand: 0.0, emoji: '<:4R:1379228980426571826>' },
  '4B': { value: 4, colour: 'Black', rand: 0.0, emoji: '<:4B:1379228954770018416>' },
  '4G': { value: 4, colour: 'Green', rand: 0.0, emoji: '<:4G:1574583135906172958>' },
  '4U': { value: 4, colour: 'Blue', rand: 0.0, emoji: '<:4U:1574583134085714050>' },
  '5R': { value: 5, colour: 'Red', rand: 0.0, emoji: '<:5R:1379229032511570042>' },
  '5B': { value: 5, colour: 'Black', rand: 0.0, emoji: '<:5B:1379229011263361136>' },
  '5G': { value: 5, colour: 'Green', rand: 0.0, emoji: '<:5G:1574583140461187183>' },
  '5U': { value: 5, colour: 'Blue', rand: 0.0, emoji: '<:5U:1574583137722306691>' },
  '6R': { value: 6, colour: 'Red', rand: 0.0, emoji: '<:6R:1379229085104078978>' },
  '6B': { value: 6, colour: 'Black', rand: 0.0, emoji: '<:6B:1379229059136884759>' },
  '6G': { value: 6, colour: 'Green', rand: 0.0, emoji: '<:6G:1574583143535738930>' },
  '6U': { value: 6, colour: 'Blue', rand: 0.0, emoji: '<:6U:1574583142004686970>' },
  '7R': { value: 7, colour: 'Red', rand: 0.0, emoji: '<:7R:1379229157568938085>' },
  '7B': { value: 7, colour: 'Black', rand: 0.0, emoji: '<:7B:1379229132482678865>' },
  '7G': { value: 7, colour: 'Green', rand: 0.0, emoji: '<:7G:1574583146815684628>' },
  '7U': { value: 7, colour: 'Blue', rand: 0.0, emoji: '<:7U:1574583145259339817>' },
  '8R': { value: 8, colour: 'Red', rand: 0.0, emoji: '<:8R:1379229214980575312>' },
  '8B': { value: 8, colour: 'Black', rand: 0.0, emoji: '<:8B:1379229188027973823>' },
  '8G': { value: 8, colour: 'Green', rand: 0.0, emoji: '<:8G:1574583150439305216>' },
  '8U': { value: 8, colour: 'Blue', rand: 0.0, emoji: '<:8U:1574583148547936469>' },
  '9R': { value: 9, colour: 'Red', rand: 0.0, emoji: '<:9R:1379229274908659712>' },
  '9B': { value: 9, colour: 'Black', rand: 0.0, emoji: '<:9B:1379229247725633648>' },
  '9G': { value: 9, colour: 'Green', rand: 0.0, emoji: '<:9G:1574583154587467786>' },
  '9U': { value: 9, colour: 'Blue', rand: 0.0, emoji: '<:9U:1574583152846839818>' },
  '10R': { value: 10, colour: 'Red', rand: 0.0, emoji: '<:10R:1379229815093071922>' },
  '10B': { value: 10, colour: 'Black', rand: 0.0, emoji: '<:10B:1379229792582373376>' },
  '10G': { value: 10, colour: 'Green', rand: 0.0, emoji: '<:10G:1574583158228127934>' },
  '10U': { value: 10, colour: 'Blue', rand: 0.0, emoji: '<:10U:1574583156281974906>' },
  '11R': { value: 10, colour: 'Red', rand: 0.0, emoji: '<:JR:1379229867710742539>' }, // Jack
  '11B': { value: 10, colour: 'Black', rand: 0.0, emoji: '<:JB:1379229843324928070>' }, // Jack
  '11G': { value: 10, colour: 'Green', rand: 0.0, emoji: '<:JG:1574583171977314415>' }, // Jack
  '11U': { value: 10, colour: 'Blue', rand: 0.0, emoji: '<:JU:1574583170102464636>' }, // Jack
  '12R': { value: 10, colour: 'Red', rand: 0.0, emoji: '<:QR:1379229917258059846>' }, // Queen
  '12B': { value: 10, colour: 'Black', rand: 0.0, emoji: '<:QB:1379229900019470366>' }, // Queen
  '12G': { value: 10, colour: 'Green', rand: 0.0, emoji: '<:QG:1574583179103441008>' }, // Queen
  '12U': { value: 10, colour: 'Blue', rand: 0.0, emoji: '<:QU:1574583176582537217>' }, // Queen
  '13R': { value: 10, colour: 'Red', rand: 0.0, emoji: '<:KR:1379229959998013562>' }, // King
  '13B': { value: 10, colour: 'Black', rand: 0.0, emoji: '<:KB:1379229937369616414>' }, // King
  '13G': { value: 10, colour: 'Green', rand: 0.0, emoji: '<:KG:1574583175236161659>' }, // King
  '13U': { value: 10, colour: 'Blue', rand: 0.0, emoji: '<:KU:1574583173558575215>' }, // King
  '14R': { value: 11, colour: 'Red', rand: 0.0, emoji: '<:AR:1379229999722266824>' }, // Ace
  '14B': { value: 11, colour: 'Black', rand: 0.0, emoji: '<:AB:1379241657492570233>' }, // Ace
  '14G': { value: 11, colour: 'Green', rand: 0.0, emoji: '<:AG:1574583168668012554>' }, // Ace
  '14U': { value: 11, colour: 'Blue', rand: 0.0, emoji: '<:AU:1574583160103108618>' }, // Ace
};