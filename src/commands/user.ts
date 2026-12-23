import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, PermissionFlagsBits, ChannelType } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { guildOnly } from '../lib/discord';
import { leaderboard } from '../features/user/leaderboard';
import { leaderboardEOTM } from '../features/user/leaderboardEOTM';
import { leaderboardManagerial } from '../features/user/leaderboardManagerial';
import { showAchievableMedals } from '../features/user/showAchievableMedals';
import { showProfile } from '../features/user/showProfile';
import { update } from '../features/user/update';
import { checkVC } from '../features/user/checkVC';

export class UserCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'user',
      subcommands: [
        { name: 'leaderboard', chatInputRun: guildOnly(leaderboard), preconditions: ['ELMember'] },
        { name: 'show-achievable-medals', chatInputRun: guildOnly(showAchievableMedals), preconditions: ['ELMember'] },
        { name: 'show-profile', chatInputRun: guildOnly(showProfile), preconditions: ['ELMember'] },
        { name: 'update', chatInputRun: guildOnly(update) },
        {
          name: 'leaderboards',
          type: 'group',
          entries: [
            { name: 'engineer-of-the-month', chatInputRun: guildOnly(leaderboardEOTM), preconditions: ['ELMember'] },
            { name: 'supervisory-board', chatInputRun: guildOnly(leaderboardManagerial), preconditions: ['HROnly'] },
          ],
        },
        { name: 'check-vc', chatInputRun: guildOnly(checkVC) }
      ],
    });
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('user')
          .setDescription('Main commands for managing the server.')
          .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
          .setContexts(InteractionContextType.Guild)
          //
          .addSubcommand((subcommand) =>
            // Leaderboard
            subcommand.setName('leaderboard').setDescription('Displays the leaderboard of the top 10 Technicians'),
          )
          .addSubcommandGroup((subcommandGroup) =>
            // SSecondary Leaderboard Commands
            subcommandGroup
              .setName('leaderboards')
              .setDescription('Displays the alternative leaderboards')
              .addSubcommand((subcommand) =>
                // EOTM Leaderboard
                subcommand.setName('engineer-of-the-month').setDescription('Displays the leaderboard of the top 10 EOTM candidates'),
              )
              .addSubcommand((subcommand) =>
                // Managerial Leaderboard
                subcommand.setName('supervisory-board').setDescription('Displays the Supervisory Leaderboard'),
              ),
          )
          .addSubcommand((subcommand) =>
            // Show Medals
            subcommand.setName('show-achievable-medals').setDescription('Displays all of the medals you can earn'),
          )
          .addSubcommand((subcommand) =>
            // Show Profiles
            subcommand
              .setName('show-profile')
              .setDescription('Displays your Technician Profile')
              .addUserOption((option) =>
                option
                  .setName('user')
                  .setDescription('User to show profile of, if left empty, it will show your own profile.')
                  .setRequired(false),
              ),
          )
          .addSubcommand((subcommand) =>
            // Update
            subcommand
              .setName('update')
              .setDescription('Update your account')
              .addUserOption((option) =>
                option.setName('user').setDescription('User to update, if left empty, it will update your own account.').setRequired(false),
              ),
          )
          .addSubcommand((subcommand) =>
            subcommand
            .setName('check-vc')
            .setDescription('Sorts Everyone in a voice channel by whether they hold enough tokens or not')
            .addIntegerOption((option) =>
              option
                .setName('amount')
                .setDescription('Token Amount to check for (default 200)')
                .setMinValue(0)
                .setRequired(false)
              )
            .addChannelOption((option) =>
              option
                .setName('channel')
                .setDescription('Voice channel to check. If left empty, it uses the one you are in.')
                .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
                .setRequired(false)
              )
          ),
      { guildIds: [GUILD_ID] },
    );
  }
}
