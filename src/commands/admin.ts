import { Subcommand } from '@sapphire/plugin-subcommands';
import { ChannelType, InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { GUILD_ID, ROLES } from '../lib/constants';
import { guildOnly } from '../lib/discord';
import { INFO_PANELS } from '../lib/panels/infoPanels';
import { autocompleteActiveKeys, createKey, listKeys, revokeKey } from '../features/admin/apiKey';
import { postApplicationPanel } from '../features/admin/applicationPanel';
import { clearUser } from '../features/admin/clearUser';
import { eotmReset } from '../features/admin/eotmReset';
import { postInfoPanel, updateInfoPanels } from '../features/admin/infoPanel';
import { relinkUser } from '../features/admin/relinkUser';
import { resetManagerialTokens } from '../features/admin/resetManagerialTokens';
import { say } from '../features/admin/say';
import { tempRole } from '../features/admin/tempRole';
import { postVerifyPanel } from '../features/admin/verifyPanel';
import { cancelDrive, driveStatus, pingDrive, startDrive } from '../features/admin/verifyDrive';

export class AdminCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'admin',
      subcommands: [
        {
          name: 'api-key',
          type: 'group',
          entries: [
            { name: 'create', chatInputRun: guildOnly(createKey), preconditions: [['AdminOnly', 'DeveloperOnly']] },
            { name: 'list', chatInputRun: guildOnly(listKeys), preconditions: [['AdminOnly', 'DeveloperOnly']] },
            { name: 'revoke', chatInputRun: guildOnly(revokeKey), preconditions: [['AdminOnly', 'DeveloperOnly']] },
          ],
        },
        { name: 'application-panel', chatInputRun: guildOnly(postApplicationPanel), preconditions: ['DeveloperOnly'] },
        { name: 'clear-user', chatInputRun: guildOnly(clearUser), preconditions: ['AdminOnly'] },
        { name: 'eotm-reset', chatInputRun: guildOnly(eotmReset), preconditions: ['AdminOnly'] },
        { name: 'panel-post', chatInputRun: guildOnly(postInfoPanel), preconditions: ['DeveloperOnly'] },
        { name: 'panel-update', chatInputRun: guildOnly(updateInfoPanels), preconditions: ['DeveloperOnly'] },
        { name: 'relink', chatInputRun: guildOnly(relinkUser), preconditions: ['AdminOnly'] },
        { name: 'reset-managerial-tokens', chatInputRun: guildOnly(resetManagerialTokens), preconditions: ['AdminOnly'] },
        { name: 'say', chatInputRun: guildOnly(say), preconditions: ['DeveloperOnly'] },
        { name: 'temp-role', chatInputRun: guildOnly(tempRole), preconditions: ['AdminOnly'] },
        { name: 'verify-panel', chatInputRun: guildOnly(postVerifyPanel), preconditions: ['DeveloperOnly'] },
        {
          name: 'verify-drive',
          type: 'group',
          entries: [
            { name: 'start', chatInputRun: guildOnly(startDrive), preconditions: [['AdminOnly', 'DeveloperOnly']] },
            { name: 'ping', chatInputRun: guildOnly(pingDrive), preconditions: [['AdminOnly', 'DeveloperOnly']] },
            { name: 'status', chatInputRun: guildOnly(driveStatus), preconditions: [['AdminOnly', 'DeveloperOnly']] },
            { name: 'cancel', chatInputRun: guildOnly(cancelDrive), preconditions: [['AdminOnly', 'DeveloperOnly']] },
          ],
        },
      ],
    });
  }

  public override async autocompleteRun(interaction: Subcommand.AutocompleteInteraction) {
    if (interaction.options.getSubcommandGroup(false) === 'api-key' && interaction.options.getSubcommand(false) === 'revoke') {
      return autocompleteActiveKeys(interaction);
    }
    return interaction.respond([]);
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('admin')
          .setDescription('Admin commands for managing the server.') // Removed .setDefaultMemberPermissions(PermissionFlagsBits.Administrator) because ibreeily can't flipping see it anymore :skull:
          .setContexts(InteractionContextType.Guild)
          .addSubcommandGroup((group) =>
            // API KEY
            group
              .setName('api-key')
              .setDescription('Keys for the public token API used by Roblox games')
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('create')
                  .setDescription('Creates a key that can read balances and award tokens (shown once)')
                  .addStringOption((option) =>
                    option.setName('name').setDescription('What the key is for, e.g. the game name').setRequired(true).setMaxLength(100),
                  ),
              )
              .addSubcommand((subcommand) => subcommand.setName('list').setDescription('Lists the API keys and when they were last used'))
              .addSubcommand((subcommand) =>
                subcommand
                  .setName('revoke')
                  .setDescription('Revokes an API key; it stops working within 30 seconds')
                  .addStringOption((option) =>
                    option.setName('key').setDescription('The key to revoke').setRequired(true).setAutocomplete(true),
                  ),
              ),
          )
          .addSubcommand((subcommand) =>
            // APPLICATION PANEL
            subcommand
              .setName('application-panel')
              .setDescription('Posts the application (promotion exam) panel')
              .addChannelOption((option) =>
                option
                  .setName('channel')
                  .setDescription('Channel to post in. If left empty, it posts in the current channel.')
                  .addChannelTypes(ChannelType.GuildText)
                  .setRequired(false),
              ),
          )
          .addSubcommand((subcommand) =>
            // CLEAR USER
            subcommand
              .setName('clear-user')
              .setDescription("Clears a user's profile from the database")
              .addUserOption((option) =>
                option
                  .setName('user')
                  .setDescription('User to show profile of, if left empty, it will show your own profile.')
                  .setRequired(true),
              ),
          )
          .addSubcommand((subcommand) =>
            // EOTM RESET
            subcommand.setName('eotm-reset').setDescription('Resets the Engineer of the Month leaderboard.'),
          )
          .addSubcommand((subcommand) =>
            // PANEL POST
            subcommand
              .setName('panel-post')
              .setDescription('Posts an info panel (e.g. server rules + Information Hub)')
              .addStringOption((option) =>
                option
                  .setName('panel')
                  .setDescription('Panel to post')
                  .setRequired(true)
                  .addChoices(...[...INFO_PANELS.values()].map((panel) => ({ name: panel.label, value: panel.id }))),
              )
              .addChannelOption((option) =>
                option
                  .setName('channel')
                  .setDescription("Channel to post in. If left empty, it posts in the panel's usual channel.")
                  .addChannelTypes(ChannelType.GuildText)
                  .setRequired(false),
              ),
          )
          .addSubcommand((subcommand) =>
            // PANEL UPDATE
            subcommand
              .setName('panel-update')
              .setDescription('Updates every info panel in a channel in place with its latest content')
              .addChannelOption((option) =>
                option
                  .setName('channel')
                  .setDescription('Channel whose panels to update. If left empty, it updates the current channel.')
                  .addChannelTypes(ChannelType.GuildText)
                  .setRequired(false),
              ),
          )
          .addSubcommand((subcommand) =>
            // RELINK
            subcommand
              .setName('relink')
              .setDescription('Changes or clears the Roblox account linked to a member')
              .addUserOption((option) => option.setName('user').setDescription('Member whose Roblox link to change').setRequired(true))
              .addStringOption((option) =>
                option
                  .setName('roblox')
                  .setDescription('New Roblox username or ID. Leave empty to clear the link so they re-verify.')
                  .setRequired(false)
                  .setMaxLength(50),
              )
              .addBooleanOption((option) =>
                option.setName('force').setDescription('Move the account even if another member has it linked').setRequired(false),
              )
              .addStringOption((option) =>
                option.setName('reason').setDescription('Why the link is being changed').setRequired(false).setMaxLength(200),
              ),
          )
          .addSubcommand((subcommand) =>
            // RESET MANAGERIAL TOKENS
            subcommand
              .setName('reset-managerial-tokens')
              .setDescription('Resets the weekly managerial tokens for all users in the server.'),
          )
          .addSubcommand((subcommand) =>
            // SAY
            subcommand
              .setName('say')
              .setDescription('Repeats what you say!')
              .addStringOption((option) => option.setName('text').setDescription('The text to copy!').setRequired(false))
              .addChannelOption((option) =>
                option
                  .setName('channel')
                  .setDescription('The channel to send the message in. If left empty, it will send in the current channel.')
                  .addChannelTypes(ChannelType.GuildText)
                  .setRequired(false),
              )
              .addStringOption((option) =>
                option.setName('reply-id').setDescription('The ID of the message to reply to.').setRequired(false),
              ),
          )
          .addSubcommand((subcommand) =>
            // TEMP ROLE
            subcommand
              .setName('temp-role')
              .setDescription('Gives a user a temporary role')
              .addUserOption((option) => option.setName('user').setDescription('User to give the role to').setRequired(true))
              .addStringOption((option) =>
                option
                  .setName('role')
                  .setDescription('Role to give the user')
                  .setRequired(true)
                  .addChoices(
                    { name: `[IMAGE-PERMS]`, value: ROLES.IMAGE_PERMS },
                    { name: `[HIGH STAKES]`, value: ROLES.HIGH_STAKES },
                    { name: `Engineer of the Month`, value: ROLES.ENGINEER_OF_THE_MONTH },
                  ),
              )
              .addIntegerOption((option) =>
                option.setName('duration').setDescription('Duration to give the role for, in days').setRequired(true),
              ),
          )
          .addSubcommand((subcommand) =>
            // VERIFY PANEL
            subcommand
              .setName('verify-panel')
              .setDescription('Posts the Verify / Update panel')
              .addChannelOption((option) =>
                option
                  .setName('channel')
                  .setDescription('Channel to post in. If left empty, it posts in the verification channel.')
                  .addChannelTypes(ChannelType.GuildText)
                  .setRequired(false),
              ),
          )
          .addSubcommandGroup((group) =>
            // VERIFY DRIVE
            group
              .setName('verify-drive')
              .setDescription('Makes every E&L member verify, then removes those who did not')
              .addSubcommand((subcommand) =>
                subcommand.setName('start').setDescription('Gives unverified E&L members the Unverified role (no ping yet)'),
              )
              .addSubcommand((subcommand) =>
                subcommand.setName('ping').setDescription('Pings the Unverified role; the first ping starts the 7-day countdown'),
              )
              .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Shows the current verification drive'))
              .addSubcommand((subcommand) =>
                subcommand.setName('cancel').setDescription('Cancels the verification drive without removing anyone'),
              ),
          ),
      { guildIds: [GUILD_ID] },
    );
  }
}
