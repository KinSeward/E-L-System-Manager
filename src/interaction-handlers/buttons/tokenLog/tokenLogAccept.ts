import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { sequelize } from '../../../lib/database/connections';
import { JobTracker, Managerial, UserData } from '../../../lib/database/models';
import { dmUser } from '../../../lib/discord';
import { getDuty } from '../../../lib/reviews/duties';
import {
  assistantsText,
  dmAssistants,
  lockTokenLog,
  payAssistants,
  recordApproval,
  takeAssistants,
  canReviewTokenLogs,
  claimTokenLog,
  logTransaction,
  markReviewed,
  matchReview,
  replyEphemeral,
} from '../../../lib/reviews/logReview';

/** Accept button on a token log: pays the duty reward and bumps the job counters. */
export class TokenLogAcceptHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const keyId = matchReview(interaction, 'tokenlog-accept');
    return keyId ? this.some(keyId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, keyId: string) {
    if (!canReviewTokenLogs(interaction.member)) return replyEphemeral(interaction, 'You do not have permission to review token logs!');

    await interaction.reply({ content: 'Accepting log <a:loading:1570923021416538153>', flags: MessageFlags.Ephemeral });

    // Claim and every payout share one transaction, so a failure rolls the claim back instead of losing the reward.
    type Outcome = { error: string } | { userId: string; dutyKey: string; reward: number; balance: number; assistants: string[] };
    let outcome: Outcome;
    try {
      outcome = await sequelize.transaction(async (transaction): Promise<Outcome> => {
        const log = await lockTokenLog(keyId, transaction);
        if (!log) return { error: 'This token log has already been reviewed.' };
        const duty = getDuty(log.duty);
        if (!duty) return { error: `Unknown duty "${log.duty}"; this log cannot be approved.` };
        if (!(await claimTokenLog(keyId, transaction))) return { error: 'This token log has already been reviewed.' };

        const assistants = await takeAssistants(keyId, transaction);
        // A reviewer's "Edit Amount" overrides the duty's reward. The row lock means this is the amount at claim time.
        const reward = log.amount ?? duty.reward;

        const [user] = await UserData.findOrCreate({ where: { userId: log.userId }, transaction });
        await user.increment({ tokens: reward, totaltokens: reward, totaljobs: 1 }, { transaction });
        await user.reload({ transaction });

        const [reviewer] = await Managerial.findOrCreate({ where: { userId: interaction.user.id }, transaction });
        await reviewer.increment('count', { transaction });

        if (duty.counter) {
          const [jobs] = await JobTracker.findOrCreate({ where: { userId: log.userId }, transaction });
          await jobs.increment(duty.counter, { transaction });
        }

        await payAssistants(assistants, reward, transaction);
        for (const assistantId of assistants) {
          const [assistant] = await UserData.findOrCreate({ where: { userId: assistantId }, transaction });
          await assistant.increment('totaljobs', { transaction });

          if (duty.counter) {
            const [assistantJobs] = await JobTracker.findOrCreate({ where: { userId: assistantId }, transaction });
            await assistantJobs.increment(duty.counter, { transaction });
          }
        }

        await recordApproval(log, 'token', interaction.user.id, reward, assistants, transaction, { duty: log.duty });
        return { userId: log.userId, dutyKey: log.duty, reward, balance: user.tokens, assistants };
      });
    } catch (error) {
      console.error('Failed to accept token log', error);
      await interaction
        .editReply('An error occurred while accepting this token log. Please try again later.')
        .catch((editError) => console.error('Failed to update token log acceptance reply', editError));
      return;
    }
    if ('error' in outcome) {
      await interaction.editReply(outcome.error).catch((error) => console.error('Failed to update token log acceptance reply', error));
      return;
    }

    const { userId, dutyKey, reward, balance, assistants } = outcome;
    const duty = getDuty(dutyKey)!;

    await interaction
      .editReply(`Token Log Accepted (${reward} tokens each).`)
      .catch((error) => console.error('Failed to update token log acceptance reply', error));
    await markReviewed(interaction.message, true, interaction.user.id);
    await logTransaction(
      interaction,
      keyId,
      0x79d638,
      'Token Log Approved',
      [
        `**User**\n<@${userId}> +${reward} tokens (New Balance: ${balance})`,
        `**Duty**\n${duty.name}`,
        ...(assistants.length > 0 ? [`**Assistants**\n${assistantsText(assistants)} (+${reward} tokens each)`] : []),
      ],
      interaction.message.url,
    );
    await dmUser(interaction.client, userId, `Your (${duty.name}) token log was APPROVED, granting you ${reward} tokens.`);
    await dmAssistants(
      interaction.client,
      assistants,
      `You assisted on <@${userId}>'s (${duty.name}) token log, which was APPROVED, granting you ${reward} tokens.`,
    );
  }
}
