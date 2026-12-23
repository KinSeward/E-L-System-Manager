import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags } from 'discord.js';
import type { ModalSubmitInteraction } from 'discord.js';
import { sequelize } from '../../../lib/database/connections';
import { Managerial } from '../../../lib/database/models';
import { dmUser } from '../../../lib/discord';
import { getDuty } from '../../../lib/reviews/duties';
import {
  canReviewTokenLogs,
  claimTokenLog,
  lockTokenLog,
  logTransaction,
  markReviewed,
  matchReview,
  recordDenial,
  replyEphemeral,
  takeAssistants,
} from '../../../lib/reviews/logReview';

/** Deny-reason modal for a token log: denies the log and tells the submitter why. */
export class TokenLogDenyReasonHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const keyId = matchReview(interaction, 'tokenlog-deny-reason');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ModalSubmitInteraction<'cached'>, keyId: string) {
    if (!canReviewTokenLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review token logs!');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reason = interaction.fields.getTextInputValue('reason');
    // Claim, assistants, the denial event and the reviewer's count commit together, so a failure part way leaves the
    // log pending instead of deleted with no denial recorded.
    const log = await sequelize.transaction(async (transaction) => {
      const pending = await lockTokenLog(keyId, transaction);
      if (!pending || !(await claimTokenLog(keyId, transaction))) return null;
      await takeAssistants(keyId, transaction);
      await recordDenial(pending, 'token', interaction.user.id, reason, { duty: pending.duty }, transaction);
      const [reviewer] = await Managerial.findOrCreate({ where: { userId: interaction.user.id }, transaction });
      await reviewer.increment('count', { transaction });
      return pending;
    });
    if (!log) return interaction.editReply('This token log has already been reviewed.');

    const dutyName = getDuty(log.duty)?.name ?? log.duty;
    const informed = await dmUser(
      interaction.client,
      log.userId,
      `Your (${dutyName}) token log was DENIED by <@${interaction.user.id}> for the reason: ${reason}`,
    );
    await interaction
      .editReply({
        content: informed ? 'Token Log Denied. User informed.' : 'Token Log Denied. User unable to be contacted.',
      })
      .catch(() => console.log('Failed to reply to log review'));

    if (interaction.isFromMessage()) await markReviewed(interaction.message, false, interaction.user.id, reason);
    await logTransaction(
      interaction,
      keyId,
      0xd93737,
      'Token Log Denied',
      [`**User**\n<@${log.userId}>`, `**Duty**\n${dutyName}`, `**Reason**\n${reason}`],
      interaction.isFromMessage() ? interaction.message.url : undefined,
    );
  }
}
