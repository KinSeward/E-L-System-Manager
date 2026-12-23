import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { TokenLog } from '../../../lib/database/models';
import { canReviewTokenLogs, denyReasonModal, matchReview, replyEphemeral } from '../../../lib/reviews/logReview';
import { reviewId } from '../../../lib/reviews/reviewIds';

/** Deny button on a token log: asks for a reason. The denial itself happens in tokenLogDenyReason.ts. */
export class TokenLogDenyHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'tokenlog-deny');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    if (!canReviewTokenLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review token logs!');
    if (!(await TokenLog.count({ where: { keyId } }))) return replyEphemeral(interaction, 'This token log has already been reviewed.');
    await interaction.showModal(denyReasonModal(reviewId('tokenlog-deny-reason', keyId), 'Token Log Denial Reason'));
  }
}
