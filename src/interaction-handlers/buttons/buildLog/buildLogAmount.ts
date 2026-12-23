import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { BuildLog } from '../../../lib/database/models';
import { amountModal, canReviewBuildLogs, matchReview, replyEphemeral } from '../../../lib/reviews/logReview';
import { reviewId } from '../../../lib/reviews/reviewIds';

/** "Edit Amount" button on a build log: opens a modal prefilled with the current reward. */
export class BuildLogAmountHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'buildlog-amount');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    if (!canReviewBuildLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review build logs!');
    const log = await BuildLog.findOne({ where: { keyId } });
    if (!log) return replyEphemeral(interaction, 'This build log has already been reviewed.');
    await interaction.showModal(amountModal(reviewId('buildlog-amount-set', keyId), log.amount));
  }
}
