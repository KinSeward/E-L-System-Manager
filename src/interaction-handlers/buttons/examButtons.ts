import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { handleExamClick, parseExamButton, type ExamButton } from '../../lib/exams/session';

export class ExamButtonsHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const button = parseExamButton(interaction.customId);
    return button ? this.some(button) : this.none();
  }

  public async run(interaction: ButtonInteraction, button: ExamButton) {
    try {
      await handleExamClick(interaction, button);
    } catch (error) {
      console.error(`Failed to handle exam button ${interaction.customId}`, error);
      const content = 'Something went wrong with that button. Please try again.';
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  }
}
