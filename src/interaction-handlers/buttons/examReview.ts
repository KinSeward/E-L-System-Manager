import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { handleReviewDecision } from '../../lib/exams/session';
import { parseReviewButton, type ReviewDecision } from '../../lib/exams/written';

/** Pass/Fail on a written exam review post. */
export class ExamReviewHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const target = parseReviewButton(interaction.customId);
    return target && interaction.inCachedGuild() ? this.some(target) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, target: { decision: ReviewDecision; attemptId: string }) {
    try {
      await handleReviewDecision(interaction, target);
    } catch (error) {
      console.error(`Failed to handle exam review button ${interaction.customId}`, error);
      const content = 'Something went wrong with that review. Please check the attempt and try again.';
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  }
}
