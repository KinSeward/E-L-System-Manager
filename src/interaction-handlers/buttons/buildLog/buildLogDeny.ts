import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { BuildLog } from '../../../lib/database/models';
import { canReviewBuildLogs, denyReasonModal, matchReview, replyEphemeral } from '../../../lib/reviews/logReview';
import { reviewId } from '../../../lib/reviews/reviewIds';

/** Deny button on a build log: asks for a reason. The denial itself happens in buildLogDenyReason.ts. */
export class BuildLogDenyHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'buildlog-deny');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    if (!canReviewBuildLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review build logs!');
    if (!(await BuildLog.count({ where: { keyId } }))) return replyEphemeral(interaction, 'This build log has already been reviewed.');
    await interaction.showModal(denyReasonModal(reviewId('buildlog-deny-reason', keyId), 'Build Log Denial Reason'));
  }
}
