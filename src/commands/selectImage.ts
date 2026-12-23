// "Select Image" message context menu, ported from esmBot commands/message/select-image.js and
// src/utils/rerunprompt.ts (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import { Command } from '@sapphire/framework';
import { ApplicationCommandType, InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { selectImage } from '../features/gif/selectImage';

export class SelectImageCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: 'Select Image' });
  }

  public override registerApplicationCommands(registry: Command.Registry) {
    registry.registerContextMenuCommand(
      (builder) =>
        builder
          .setName('Select Image')
          .setType(ApplicationCommandType.Message)
          .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
          .setContexts(InteractionContextType.Guild),
      { guildIds: [GUILD_ID] },
    );
  }

  public override async contextMenuRun(interaction: Command.ContextMenuCommandInteraction) {
    if (!interaction.isMessageContextMenuCommand() || !interaction.inCachedGuild()) return;
    await selectImage(interaction);
  }
}
