import { Listener } from '@sapphire/framework';
import { SubcommandPluginEvents, type ChatInputSubcommandSuccessPayload } from '@sapphire/plugin-subcommands';
import { recordCommand } from '../../lib/events';

/** Records each subcommand that ran without throwing, for the bot usage dashboard. */
export class ChatInputSubcommandSuccessListener extends Listener<typeof SubcommandPluginEvents.ChatInputSubcommandSuccess> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: SubcommandPluginEvents.ChatInputSubcommandSuccess });
  }

  public async run(_interaction: unknown, _subcommand: unknown, { interaction }: ChatInputSubcommandSuccessPayload) {
    await recordCommand(interaction, 'ok');
  }
}
