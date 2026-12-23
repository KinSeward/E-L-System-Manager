import { Listener } from '@sapphire/framework';
import { Events } from 'discord.js';
import type { Message } from 'discord.js';
import { replyToFaq } from '../features/events/faqReply';

export class MessageCreateListener extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    // The client has no DM intents, so every message it sees is a guild message.
    if (!message.inGuild() || message.author.bot) return;
    await replyToFaq(message);
  }
}
