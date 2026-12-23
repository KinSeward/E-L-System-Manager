import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { TokenLog } from '../../../lib/database/models';
import { getDuty } from '../../../lib/reviews/duties';
import { amountModal, canReviewTokenLogs, matchReview, replyEphemeral } from '../../../lib/reviews/logReview';
import { reviewId } from '../../../lib/reviews/reviewIds';

/** "Edit Amount" button on a token log: opens a modal prefilled with the current reward. */
export class TokenLogAmountHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'tokenlog-amount');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    if (!canReviewTokenLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review token logs!');
    const log = await TokenLog.findOne({ where: { keyId } });
    if (!log) return replyEphemeral(interaction, 'This token log has already been reviewed.');
    const current = log.amount ?? getDuty(log.duty)?.reward ?? 1;
    await interaction.showModal(amountModal(reviewId('tokenlog-amount-set', keyId), current, 'Edit Token Log Reward'));
  }
}
