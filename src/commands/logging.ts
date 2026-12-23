import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandSubcommandBuilder } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { guildOnly } from '../lib/discord';
import { DUTY_CHOICES } from '../lib/reviews/duties';
import { buildlog } from '../features/logging/buildLog';
import { tokenlog } from '../features/logging/tokenLog';
import { fetchmedal } from '../features/logging/fetchMedal';
import { relink, verify } from '../features/logging/verify';
import { ASSISTANT_OPTIONS, BUILD_TIER_CHOICES } from '../lib/reviews/logReview';

/** Adds the optional assistant-1 to assistant-3 user options. Each assistant gets the same reward on approval. */
function addAssistantOptions(subcommand: SlashCommandSubcommandBuilder) {
  for (const [index, name] of ASSISTANT_OPTIONS.entries()) {
    subcommand.addUserOption((option) =>
      option
        .setName(name)
        .setDescription(`Assistant ${index + 1} who helped (paid the same reward)`)
        .setRequired(false),
    );
  }
  return subcommand;
}

export class LoggingCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'logging',
      subcommands: [
        { name: 'build-log', chatInputRun: guildOnly(buildlog), preconditions: ['ELMember'] },
        { name: 'token-log', chatInputRun: guildOnly(tokenlog), preconditions: ['ELMember'] },
        { name: 'fetch-medal', chatInputRun: guildOnly(fetchmedal), preconditions: ['ELMember'] },
        { name: 'verify', chatInputRun: guildOnly(verify) },
        { name: 'relink', chatInputRun: guildOnly(relink) },
      ],
    });
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('logging')
          .setDescription('Logging commands for managing the logging system.')
          .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
          .setContexts(InteractionContextType.Guild)
          .addSubcommand((subcommand) =>
            // Build Logging. Discord requires every required option to come before the optional ones.
            addAssistantOptions(
              subcommand
                .setName('build-log')
                .setDescription('Completes a build log')
                .addStringOption((option) =>
                  option
                    .setName('build-size')
                    .setDescription('How many deployables did you place?')
                    .setRequired(true)
                    .addChoices(...BUILD_TIER_CHOICES),
                )
                .addStringOption((option) => option.setName('location').setDescription('Where did you build?').setRequired(true))
                .addAttachmentOption((option) =>
                  option
                    .setName('map-screenshot')
                    .setDescription('A screenshot of the map with the build location selected')
                    .setRequired(true),
                )
                .addAttachmentOption((option) => option.setName('build-picture').setDescription('A picture of the build').setRequired(true))
                .addAttachmentOption((option) => option.setName('build-picture-2').setDescription('Additional build picture').setRequired(false))
                .addAttachmentOption((option) => option.setName('build-picture-3').setDescription('Additional build picture').setRequired(false))
                .addAttachmentOption((option) => option.setName('build-picture-4').setDescription('Additional build picture').setRequired(false))
                .addStringOption((option) =>
                  option.setName('further-information').setDescription('Do you want to add anything else?').setRequired(false),
                ),
            ),
          )
          .addSubcommand((subcommand) =>
            // Token Logging
            addAssistantOptions(
              subcommand
                .setName('token-log')
                .setDescription('Completes a token log to earn tokens')
                .addStringOption((option) =>
                  option
                    .setName('duty')
                    .setDescription('Which duty did you complete?')
                    .setRequired(true)
                    .addChoices(...DUTY_CHOICES),
                )
                .addAttachmentOption((option) =>
                  option
                    .setName('attachment-evidence')
                    .setDescription('An attachment option that shows you completed the duty, refer to guides for more information')
                    .setRequired(false),
                )
                .addAttachmentOption((option) => option.setName('attachment-evidence-2').setDescription('Additional evidence image').setRequired(false))
                .addAttachmentOption((option) => option.setName('attachment-evidence-3').setDescription('Additional evidence image').setRequired(false))
                .addAttachmentOption((option) => option.setName('attachment-evidence-4').setDescription('Additional evidence image').setRequired(false))
                .addStringOption((option) =>
                  option
                    .setName('evidence')
                    .setDescription('A link to the evidence that you completed the duty, refer to guides for more information')
                    .setRequired(false),
                )
                .addStringOption((option) =>
                  option.setName('further-information').setDescription('Do you want to add anything else?').setRequired(false),
                ),
            ),
          )
          .addSubcommand((subcommand) =>
            // Fetch Medal
            subcommand
              .setName('fetch-medal')
              .setDescription('Fetch a medal from your profile, leave empty to remove your current medal')
              .addStringOption((option) =>
                option
                  .setName('medal')
                  .setDescription('Which medal to fetch')
                  .setRequired(false)
                  .addChoices(
                    { name: `Maintenance Foreman`, value: `automedals;maintenanceforeman` },
                    { name: `Reserve Trailblazer`, value: `automedals;reservetrailblazer` },
                    { name: `Cargo Quartermaster`, value: `automedals;cargoquartermaster` },
                    { name: `Engineering Veteran`, value: `automedals;engineeringveteran` },
                    { name: `Champion of the Games`, value: `manualmedals;championofthegames` },
                    { name: `Medal of Service`, value: `manualmedals;medalofservice` },
                    { name: `Medal of Distinction`, value: `manualmedals;medalofdistinction` },
                    { name: `Steel Hearts, Work Never Ends`, value: `manualmedals;steelheartsworkneverends` },
                  ),
              ),
          )
          .addSubcommand((subcommand) =>
            // Verify
            subcommand.setName('verify').setDescription('Verify your account'),
          )
          .addSubcommand((subcommand) => subcommand.setName('relink').setDescription('Change your linked Roblox account')),
      { guildIds: [GUILD_ID] },
    );
  }
}
