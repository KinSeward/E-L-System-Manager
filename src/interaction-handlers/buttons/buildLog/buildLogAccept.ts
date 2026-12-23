import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { sequelize } from '../../../lib/database/connections';
import { JobTracker, UserData, Managerial } from '../../../lib/database/models';
import { dmUser } from '../../../lib/discord';
import {
  canReviewBuildLogs,
  claimBuildLog,
  dmAssistants,
  lockBuildLog,
  markReviewed,
  matchReview,
  logTransaction,
  payAssistants,
  recordApproval,
  replyEphemeral,
  takeAssistants,
} from '../../../lib/reviews/logReview';

/** Accept button on a build log: pays the log's amount (5 tokens unless a reviewer edited it). */
export class BuildLogAcceptHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'buildlog-accept');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    if (!canReviewBuildLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review build logs!');
    await interaction.reply({ content: 'Accepting log <a:loading:1570923021416538153>', flags: MessageFlags.Ephemeral });

    // Claim and payout share one transaction. The row lock means the amount paid is the amount at claim time (an
    // "Edit Amount" waits for it), and any failure rolls the claim back so the log can be accepted again.
    let result;
    try {
      result = await sequelize.transaction(async (transaction) => {
        const log = await lockBuildLog(keyId, transaction);
        if (!log || !(await claimBuildLog(keyId, transaction))) return null;

        const assistants = await takeAssistants(keyId, transaction);
        const [user] = await UserData.findOrCreate({ where: { userId: log.userId }, transaction });
        const tokensPrior = await user.tokens;
        await user.increment({ tokens: log.amount, totaltokens: log.amount, totaljobs: 1 }, { transaction });
        await payAssistants(assistants, log.amount, transaction);
        for (const assistantId of assistants) {
          const [assistant] = await UserData.findOrCreate({ where: { userId: assistantId }, transaction });
          await assistant.increment('totaljobs', { transaction });
        }

        const [reviewer] = await Managerial.findOrCreate({ where: { userId: interaction.user.id }, transaction });
        await reviewer.increment('count', { transaction });
        await recordApproval(log, 'build', interaction.user.id, log.amount, assistants, transaction);

        return { userId: log.userId, amount: log.amount, assistants, balance: tokensPrior + log.amount };
      });
    } catch (error) {
      console.error('Failed to accept build log', error);
      await interaction
        .editReply('An error occurred while accepting this build log. Please try again later.')
        .catch((editError) => console.error('Failed to update build log acceptance reply', editError));
      return;
    }
    if (!result) {
      await interaction
        .editReply('This build log has already been reviewed.')
        .catch((error) => console.error('Failed to update build log acceptance reply', error));
      return;
    }
    const { userId, amount, assistants, balance } = result;

    await interaction
      .editReply(`Build Log Accepted (${amount} tokens each).`)
      .catch((error) => console.error('Failed to update build log acceptance reply', error));
    await markReviewed(interaction.message, true, interaction.user.id);
    await dmUser(interaction.client, userId, `Your build log was approved, granting you ${amount} tokens.`);
    await logTransaction(
          interaction,
          keyId,
          0x79d638,
          'Build Log Approved',
          [
            `**User**\n<@${userId}> +${amount} tokens (New Balance: ${balance})`,
          ],
          interaction.message.url,
        );
    await dmAssistants(
      interaction.client,
      assistants,
      `You assisted on <@${userId}>'s build log, which was approved, granting you ${amount} tokens.`,
    );
  }
}
