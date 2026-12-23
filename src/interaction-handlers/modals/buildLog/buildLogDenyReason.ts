import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags } from 'discord.js';
import type { ModalSubmitInteraction } from 'discord.js';
import { sequelize } from '../../../lib/database/connections';
import { Managerial } from '../../../lib/database/models';
import { dmUser } from '../../../lib/discord';
import {
  canReviewBuildLogs,
  claimBuildLog,
  lockBuildLog,
  logTransaction,
  markReviewed,
  matchReview,
  recordDenial,
  replyEphemeral,
  takeAssistants,
} from '../../../lib/reviews/logReview';

/** Deny-reason modal for a build log: denies the log and tells the submitter why. */
export class BuildLogDenyReasonHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const keyId = matchReview(interaction, 'buildlog-deny-reason');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ModalSubmitInteraction<'cached'>, keyId: string) {
    if (!canReviewBuildLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review build logs!');

    // Answer within Discord's 3 seconds; the database work below can take longer.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reason = interaction.fields.getTextInputValue('reason');
    // Claim, assistants, the denial event and the reviewer's count commit together, so a failure part way leaves the
    // log pending instead of deleted with no denial recorded.
    const log = await sequelize.transaction(async (transaction) => {
      const pending = await lockBuildLog(keyId, transaction);
      if (!pending || !(await claimBuildLog(keyId, transaction))) return null;
      await takeAssistants(keyId, transaction);
      await recordDenial(pending, 'build', interaction.user.id, reason, {}, transaction);
      const [reviewer] = await Managerial.findOrCreate({ where: { userId: interaction.user.id }, transaction });
      await reviewer.increment('count', { transaction });
      return pending;
    });
    if (!log) {
      await interaction.editReply('This build log has already been reviewed.').catch(() => console.log('Failed to reply to log review'));
      return;
    }

    await logTransaction(
      interaction, keyId,
      0xd93737,
      'Build Log Denied',
      [`**User**\n<@${log.userId}> for the reason: ${reason}`],
      interaction.isFromMessage() ? interaction.message.url : undefined,
    );
    await interaction.editReply('Build Log Denied.').catch(() => console.log('Failed to reply to log review'));
    if (interaction.isFromMessage()) await markReviewed(interaction.message, false, interaction.user.id, reason);
    await dmUser(interaction.client, log.userId, `Your build log was DENIED by <@${interaction.user.id}> for the reason: ${reason}`);
  }
}
