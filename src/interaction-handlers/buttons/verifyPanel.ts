import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { ContainerBuilder, MessageFlags, TextDisplayBuilder, type ButtonInteraction } from 'discord.js';
import { verify } from '../../features/logging/verify';
import { VERIFY_PANEL_IDS } from '../../lib/panels/verifyPanel';

// Old panels still show Update / Need help? buttons; Verify now does everything, so they all route to it.
const PANEL_BUTTONS = new Set<string>(Object.values(VERIFY_PANEL_IDS));

/** The Verify button on the verification panel (see src/lib/verifyPanel.ts). */
export class VerifyPanelHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return PANEL_BUTTONS.has(interaction.customId) && interaction.inCachedGuild() ? this.some() : this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>) {
    try {
      await verify(interaction);
    } catch (error) {
      console.error(`Failed to handle verification panel button`, error);
      const text = 'An error occurred while processing this. Please try again later.';
      if (interaction.deferred || interaction.replied) {
        // verify defers as Components V2, so its error reply has to be a container rather than plain content.
        const container = new ContainerBuilder()
          .setAccentColor(0xa77a2a)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
        await interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch(() => {});
      } else {
        await interaction.reply({ content: text, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  }
}
