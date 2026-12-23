import { Listener, type UserError } from '@sapphire/framework';
import { SubcommandPluginEvents, type ChatInputSubcommandDeniedPayload } from '@sapphire/plugin-subcommands';
import { MessageFlags } from 'discord.js';
import { recordCommand } from '../../lib/events';

/** Tells the member why a precondition (src/preconditions) stopped their subcommand. */
export class ChatInputSubcommandDeniedListener extends Listener<typeof SubcommandPluginEvents.ChatInputSubcommandDenied> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: SubcommandPluginEvents.ChatInputSubcommandDenied });
  }

  public async run(error: UserError, { interaction }: ChatInputSubcommandDeniedPayload) {
    void recordCommand(interaction, 'denied');
    const reply = { content: error.message, flags: MessageFlags.Ephemeral } as const;
    if (interaction.deferred || interaction.replied) await interaction.followUp(reply);
    else await interaction.reply(reply);
  }
}
