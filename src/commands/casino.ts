import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { guildOnly, type GuildCommandInteraction } from '../lib/discord';
import { blackjack } from '../features/casino/blackjack';
import { roulette } from '../features/casino/roulette';
import { slots } from '../features/casino/slots';
import { account } from '../features/casino/account';
import { poker } from '../features/casino/poker';

/** Per-user cooldown shared across all casino subcommands (except the rules handouts). */
const CASINO_COOLDOWN_MS = 5_000;
const lastUsed = new Map<string, number>();

function withCooldown(handler: (interaction: GuildCommandInteraction) => Promise<unknown>) {
  return async (interaction: GuildCommandInteraction): Promise<unknown> => {
    const now = Date.now();
    const remaining = (lastUsed.get(interaction.user.id) ?? 0) + CASINO_COOLDOWN_MS - now;
    if (remaining > 0) {
      return interaction.reply({
        content: `Slow down! You can use another casino command in ${Math.ceil(remaining / 1000)}s.`,
        flags: MessageFlags.Ephemeral,
      });
    }
    lastUsed.set(interaction.user.id, now);
    setTimeout(() => {
      if (lastUsed.get(interaction.user.id) === now) lastUsed.delete(interaction.user.id);
    }, CASINO_COOLDOWN_MS).unref();
    return handler(interaction);
  };
}

const cooled = (handler: (interaction: GuildCommandInteraction) => Promise<unknown>) => guildOnly(withCooldown(handler));

export class CasinoCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'casino',
      subcommands: [
        {
          name: 'poker',
          type: 'group',
          entries: [
            { name: 'get-game-rules', chatInputRun: guildOnly(poker), preconditions: ['ELMember'] },
            { name: 'play', chatInputRun: cooled(poker), preconditions: ['ELMember'] },
          ],
        },
        {
          name: 'blackjack',
          type: 'group',
          entries: [
            { name: 'get-game-rules', chatInputRun: guildOnly(blackjack), preconditions: ['ELMember'] },
            { name: 'play', chatInputRun: cooled(blackjack), preconditions: ['ELMember'] },
          ],
        },
        {
          name: 'roulette',
          type: 'group',
          entries: [
            { name: 'get-game-rules', chatInputRun: guildOnly(roulette), preconditions: ['ELMember'] },
            { name: 'play', chatInputRun: cooled(roulette), preconditions: ['ELMember'] },
          ],
        },
        {
          name: 'slots',
          type: 'group',
          entries: [
            { name: 'get-game-rules', chatInputRun: guildOnly(slots), preconditions: ['ELMember'] },
            { name: 'play', chatInputRun: cooled(slots), preconditions: ['ELMember'] },
          ],
        },
        {
          name: 'account',
          type: 'group',
          entries: [
            { name: 'deposit-credit', chatInputRun: cooled(account), preconditions: ['ELMember'] },
            { name: 'withdraw-credit', chatInputRun: cooled(account), preconditions: ['ELMember'] },
            { name: 'check-balance', chatInputRun: cooled(account), preconditions: ['ELMember'] },
            { name: 'stats', chatInputRun: cooled(account), preconditions: ['ELMember'] },
          ],
        },
      ],
    });
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('casino')
          .setDescription('Access the Engineering & Logisitics Casino.')
          .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
          .setContexts(InteractionContextType.Guild)
          .addSubcommandGroup((subcommandGroup) =>
            subcommandGroup
              .setName('poker')
              .setDescription('Play multiplayer Texas Hold Em Poker')
              .addSubcommand((subcommand) =>
                subcommand.setName('get-game-rules').setDescription('Show the Texas Hold Em Poker rules'),
              )
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('play')
                  .setDescription('Open a multiplayer Texas Hold Em table')
                  .addIntegerOption((option) =>
                    option
                      .setName('buy-in')
                      .setDescription('Credits per player (500 max; 2500 max with High Stakes)')
                      .setRequired(true)
                      .setMinValue(20),
                  ),
              ),
          )
          .addSubcommandGroup((subcommandGroup) =>
            subcommandGroup
              .setName('blackjack')
              .setDescription('Access the Engineering & Logisitics Blackjack Game - Entertainment purposes only!')
              .addSubcommand((subcommand) =>
                subcommand.setName('get-game-rules').setDescription('Gives you a handout of the game rules and how to play'),
              )
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('play')
                  .setDescription('Start a round of Blackjack')
                  .addIntegerOption((option) =>
                    option
                      .setName('bet')
                      .setDescription('How much do you want to bet? (Casino Credits)')
                      .setRequired(true)
                      .setMinValue(5),
                  ),
              ),
          )
          .addSubcommandGroup((subcommandGroup) =>
            subcommandGroup
              .setName('roulette')
              .setDescription('Access the Engineering & Logisitics Roulette Game - Entertainment purposes only!')
              .addSubcommand((subcommand) =>
                subcommand.setName('get-game-rules').setDescription('Gives you a handout of the game rules and how to play'),
              )
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('play')
                  .setDescription('Start a round of Roulette')
                  .addIntegerOption((option) =>
                    option.setName('bet').setDescription('How much do you want to bet? (Casino Credits)').setRequired(true),
                  ),
              ),
          )
          .addSubcommandGroup((subcommandGroup) =>
            subcommandGroup
              .setName('slots')
              .setDescription('Access the Engineering & Logisitics Slots Game - Entertainment purposes only!')
              .addSubcommand((subcommand) =>
                subcommand.setName('get-game-rules').setDescription('Gives you a handout of the game rules and how to play'),
              )
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('play')
                  .setDescription('Start a round of Slots')
                  .addIntegerOption((option) =>
                    option.setName('bet').setDescription('How much do you want to bet? (Casino Credits)').setRequired(true),
                  ),
              ),
          )
          .addSubcommandGroup((subcommandGroup) =>
            subcommandGroup
              .setName('account')
              .setDescription('Access your Casino Account!')
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('deposit-credit')
                  .setDescription('Deposit Casino Credits into your account')
                  .addIntegerOption((option) =>
                    option
                      .setName('amount')
                      .setDescription('How much do you want to deposit? (Converts tokens into credit at a ratio of 1 Token : 5 Credits)')
                      .setRequired(true),
                  ),
              )
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('withdraw-credit')
                  .setDescription('Withdraw Casino Credits from your account')
                  .addIntegerOption((option) =>
                    option
                      .setName('amount')
                      .setDescription('How much do you want to deposit? (Converts credits into tokens at a ratio of 5 Credits : 1 Tokens)')
                      .setRequired(true),
                  ),
              )
              .addSubcommand((subcommand) => subcommand.setName('check-balance').setDescription('Check the balance of your Casino Account'))
              .addSubcommand((subcommand) => subcommand.setName('stats').setDescription('Check your Casino Stats')),
          ),
      { guildIds: [GUILD_ID] },
    );
  }
}
