import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ModalSubmitInteraction } from 'discord.js';
import { TokenLog } from '../../../lib/database/models';
import { BUILD_LOG_MAX_REWARD, canReviewTokenLogs, matchReview, parseAmount, replyEphemeral, setRewardLine } from '../../../lib/reviews/logReview';

/** "Edit Amount" modal on a token log: saves the new reward. Approving is still a separate Accept click. */
export class TokenLogAmountSetHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const keyId = matchReview(interaction, 'tokenlog-amount-set');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ModalSubmitInteraction<'cached'>, keyId: string) {
    if (!canReviewTokenLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review token logs!');

    const amount = parseAmount(interaction.fields.getTextInputValue('amount'));
    if (amount === null) return replyEphemeral(interaction, `The amount must be a whole number from 1 to ${BUILD_LOG_MAX_REWARD}.`);

    const [updated] = await TokenLog.update({ amount }, { where: { keyId } });
    if (!updated) return replyEphemeral(interaction, 'This token log has already been reviewed.');

    await replyEphemeral(interaction, `Reward set to ${amount} tokens. Press Accept to approve it.`);
    if (interaction.isFromMessage()) await setRewardLine(interaction.message, amount);
  }
}
