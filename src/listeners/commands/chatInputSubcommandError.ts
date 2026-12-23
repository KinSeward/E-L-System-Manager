import { Listener } from '@sapphire/framework';
import { SubcommandPluginEvents, type ChatInputSubcommandErrorPayload } from '@sapphire/plugin-subcommands';
import { ContainerBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { recordCommand } from '../../lib/events';

const ERROR_TEXT = 'An error occurred while processing this command. Please try again later.';

/**
 * Tells the member their subcommand failed. The plugin's own listener already logs the error, so handlers can
 * simply throw.
 */
export class ChatInputSubcommandErrorListener extends Listener<typeof SubcommandPluginEvents.ChatInputSubcommandError> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: SubcommandPluginEvents.ChatInputSubcommandError });
  }

  public async run(_error: unknown, { interaction }: ChatInputSubcommandErrorPayload) {
    void recordCommand(interaction, 'error');
    try {
      if (interaction.deferred && interaction.commandName === 'logging' && interaction.options.getSubcommand(false) === 'verify') {
        // /logging verify replies with Components V2, which can't be edited into plain content.
        const errorContainer = new ContainerBuilder()
          .setAccentColor(0xa77a2a)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(ERROR_TEXT));
        await interaction.editReply({ components: [errorContainer] });
      } else if (interaction.deferred) {
        await interaction.editReply({ content: ERROR_TEXT, embeds: [], components: [] });
      } else if (!interaction.replied) {
        await interaction.reply({ content: ERROR_TEXT, flags: MessageFlags.Ephemeral });
      }
    } catch (replyError) {
      this.container.logger.error('Could not send the error reply', replyError);
    }
  }
}
