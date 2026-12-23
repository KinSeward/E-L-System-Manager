import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { guildOnly } from '../lib/discord';
import { awardMedal } from '../features/mod/awardMedal';
import { changeTokens } from '../features/mod/changeTokens';
import { suspend } from '../features/mod/suspend';

export class ModCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'mod',
      subcommands: [
        { name: 'award-medal', chatInputRun: guildOnly(awardMedal), preconditions: ['HROnly'] },
        { name: 'change-tokens', chatInputRun: guildOnly(changeTokens), preconditions: ['HROnly'] },
        { name: 'suspend', chatInputRun: guildOnly(suspend), preconditions: ['HROnly'] },
      ],
    });
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('mod')
          .setDescription('Mod commands for managing the server.')
          .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
          .setContexts(InteractionContextType.Guild)
          .addSubcommand((subcommand) =>
            // AWARD MEDAL
            subcommand
              .setName('award-medal')
              .setDescription('Give a medal to a user')
              .addUserOption((option) => option.setName('user').setDescription('User to give the medal to.').setRequired(true))
              .addStringOption((option) =>
                option
                  .setName('medal')
                  .setDescription('Which medal to award')
                  .setRequired(true)
                  .addChoices(
                    { name: `Champion of the Games`, value: `manualmedals;championofthegames` },
                    { name: `Medal of Service`, value: `manualmedals;medalofservice` },
                    { name: `Medal of Distinction`, value: `manualmedals;medalofdistinction` },
                    { name: `Steel Hearts, Work Never Ends`, value: `manualmedals;steelheartsworkneverends` },
                    { name: `Maintenance Foreman`, value: `automedals;maintenanceforeman` },
                    { name: `Reserve Trailblazer`, value: `automedals;reservetrailblazer` },
                    { name: `Cargo Quartermaster`, value: `automedals;cargoquartermaster` },
                    { name: `Engineering Veteran`, value: `automedals;engineeringveteran` },
                  ),
              ),
          )
          .addSubcommand((subcommand) =>
            // CHANGE TOKENS
            subcommand
              .setName('change-tokens')
              .setDescription('Give/Remove tokens from a user')
              .addUserOption((option) => option.setName('user').setDescription('User to give/remove tokens to/from.').setRequired(true))
              .addIntegerOption((option) =>
                option
                  .setName('amount')
                  .setDescription('How much to give/remove from the user. (negative to remove e.g -100)')
                  .setRequired(true),
              )
              .addStringOption((option) => option.setName('reason').setDescription('Reason for giving/removing tokens. This WILL be sent to the users DMs.').setRequired(true))
              .addBooleanOption((option) =>
                option.setName('change-total').setDescription("Add the amount to the user's total tokens?").setRequired(true),
              ),
          )
          .addSubcommand((subcommand) =>
            // SUSPEND
            subcommand
              .setName('suspend')
              .setDescription('Suspends a user from the server')
              .addUserOption((option) => option.setName('user').setDescription('User to suspend').setRequired(true))
              .addIntegerOption((option) =>
                option.setName('duration').setDescription('Duration of the suspension in days').setRequired(true),
              ),
          ),
      { guildIds: [GUILD_ID] },
    );
  }
}
