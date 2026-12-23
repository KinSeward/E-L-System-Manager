import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { parseExamStartId } from '../../lib/panels/applicationPanel';
import { openApplications } from '../../lib/exams/apply';

/**
 * The "Start an application" button on the application panel (see src/lib/applicationPanel.ts), and the per-exam
 * Start buttons (`applications:start:<examId>`) used on the info panels.
 */
export class ApplicationPanelHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const examId = parseExamStartId(interaction.customId);
    return examId !== undefined && interaction.inCachedGuild() ? this.some(examId) : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, examId: string | null) {
    try {
      await openApplications(interaction, examId ?? undefined);
    } catch (error) {
      console.error('Failed to handle application panel button', error);
      const content = 'An error occurred while starting your application. Please try again later.';
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content, components: [] }).catch(() => {});
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}
