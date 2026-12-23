import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type StringSelectMenuInteraction } from 'discord.js';
import { APPLICATION_IDS } from '../../lib/panels/applicationPanel';
import { chooseApplication } from '../../lib/exams/apply';

/** The exam picker shown when a member qualifies for more than one application. */
export class ApplicationChooseHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.SelectMenu });
  }

  public override parse(interaction: StringSelectMenuInteraction) {
    return interaction.customId === APPLICATION_IDS.CHOOSE && interaction.inCachedGuild() ? this.some() : this.none();
  }

  public async run(interaction: StringSelectMenuInteraction<'cached'>) {
    try {
      await chooseApplication(interaction);
    } catch (error) {
      console.error('Failed to handle application picker', error);
      const content = 'An error occurred while starting your application. Please try again later.';
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content, components: [] }).catch(() => {});
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}
