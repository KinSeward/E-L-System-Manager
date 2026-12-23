import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ModalSubmitInteraction } from 'discord.js';
import { BuildLog } from '../../../lib/database/models';
import { BUILD_LOG_MAX_REWARD, canReviewBuildLogs, matchReview, parseAmount, replyEphemeral, setRewardLine } from '../../../lib/reviews/logReview';

/** "Edit Amount" modal: saves the new reward. Approving is still a separate Accept click. */
export class BuildLogAmountSetHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const keyId = matchReview(interaction, 'buildlog-amount-set');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ModalSubmitInteraction<'cached'>, keyId: string) {
    if (!canReviewBuildLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review build logs!');

    const amount = parseAmount(interaction.fields.getTextInputValue('amount'));
    if (amount === null) return replyEphemeral(interaction, `The amount must be a whole number from 1 to ${BUILD_LOG_MAX_REWARD}.`);

    const [updated] = await BuildLog.update({ amount }, { where: { keyId } });
    if (!updated) return replyEphemeral(interaction, 'This build log has already been reviewed.');

    await replyEphemeral(interaction, `Reward set to ${amount} tokens. Press Accept to approve it.`);
    if (interaction.isFromMessage()) await setRewardLine(interaction.message, amount);
  }
}
