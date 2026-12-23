import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js';
import { handleWrittenSubmit } from '../../lib/exams/session';
import { parseWrittenModal } from '../../lib/exams/written';

/** The answer modal of an exam's written section, submitted from the exam DM. */
export class ExamWrittenHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const target = parseWrittenModal(interaction.customId);
    return target ? this.some(target) : this.none();
  }

  public async run(interaction: ModalSubmitInteraction, target: { attemptId: string; index: number }) {
    try {
      await handleWrittenSubmit(interaction, target);
    } catch (error) {
      console.error(`Failed to handle written exam answer ${interaction.customId}`, error);
      const content = 'Something went wrong saving your answer. Please press Answer and try again.';
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  }
}
