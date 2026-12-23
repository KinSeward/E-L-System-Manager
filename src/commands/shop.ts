import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { GUILD_ID, ROLES } from '../lib/constants';
import { guildOnly } from '../lib/discord';
import { purchase } from '../features/shop/purchase';

export class ShopCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'shop',
      subcommands: [
        {
          name: 'purchase',
          type: 'group',
          entries: [{ name: 'unique-perms', chatInputRun: guildOnly(purchase), preconditions: ['ELMember'] }],
        },
      ],
    });
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('shop')
          .setDescription('Shop commands for managing the shop system.')
          .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
          .setContexts(InteractionContextType.Guild)
          .addSubcommandGroup((subcommandGroup) =>
            subcommandGroup
              .setName('purchase')
              .setDescription('Allows you to spend tokens for rewards')
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('unique-perms')
                  .setDescription('Gives you unique permissions for a purchasable amount of time')
                  .addStringOption((option) =>
                    option
                      .setName('role')
                      .setDescription('Role to give the user')
                      .setRequired(true)
                      .addChoices({ name: `[IMAGE-PERMS]`, value: ROLES.IMAGE_PERMS }, { name: `[HIGH STAKES]`, value: ROLES.HIGH_STAKES }),
                  )
                  .addIntegerOption((option) =>
                    option.setName('duration').setDescription('How long do you want to buy it for? (Days)').setRequired(true),
                  ),
              ),
          ),
      { guildIds: [GUILD_ID] },
    );
  }
}
