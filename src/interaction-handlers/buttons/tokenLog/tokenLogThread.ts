import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags } from 'discord.js';
import type { ButtonInteraction } from 'discord.js';
import { TokenLog } from '../../../lib/database/models';
import { getAssistants, matchReview, replyEphemeral } from '../../../lib/reviews/logReview';

/** "Open a discussion" button on a token log: opens (or reuses) a thread on the review message. The log stays pending. */
export class TokenLogThreadHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'tokenlog-thread');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    const log = await TokenLog.findOne({ where: { keyId } });
    if (!log) return replyEphemeral(interaction, 'This token log has already been reviewed.');

    // Creating the thread and adding members can take longer than Discord's 3-second reply window.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const message = interaction.message;
    try {
      const existing = message.thread;
      const thread = existing ?? (await message.startThread({ name: 'Token log discussion' }));
      // The submitter, their assistants and the reviewer who opened it.
      const members = new Set([log.userId, ...(await getAssistants(keyId)), interaction.user.id]);
      for (const userId of members) {
        await thread.members.add(userId).catch((error) => console.error(`Failed to add ${userId} to token log thread`, error));
      }
      if (!existing) await thread.send(`Discussion opened by <@${interaction.user.id}> about <@${log.userId}>'s token log.`);
      await interaction.editReply(existing ? `A discussion is already open: ${thread}` : `Discussion opened: ${thread}`);
    } catch (error) {
      console.error('Failed to open token log discussion', error);
      await interaction
        .editReply('Could not open a discussion thread. Check the bot can create threads in this channel.')
        .catch(() => console.log('Failed to reply to log review'));
    }
  }
}
