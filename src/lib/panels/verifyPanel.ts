import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import type { MessageCreateOptions } from 'discord.js';

// The verification panel: a permanent message in the verification channel with a single one-click Verify button,
// in the style of RoVer and Bloxlink. Verify links the account if needed and always syncs nickname and rank roles.
// Each press is handled in src/interaction-handlers/verifyPanel.ts and answered only to the member who pressed it.
// The buttons carry no state, so the panel keeps working across restarts.

export const VERIFY_PANEL_IDS = {
  VERIFY: 'verify-panel:verify',
  /** No longer shown. Still handled (as Verify) so panels posted before the one-button layout keep working. */
  UPDATE: 'verify-panel:update',
  /** No longer shown. Still handled (as Verify) so panels posted before the one-button layout keep working. */
  HELP: 'verify-panel:help',
} as const;

const ACCENT = 0xa77a2a;

export function verifyPanelMessage(): MessageCreateOptions {
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          `# E&L Verification`,
          `Welcome to E&L, We use our own custom verification system. In order to unlock the server you'll need to verify your Roblox Account with your Discord account! Make sure you are in the [E&L](https://www.roblox.com/communities/33827364/Engin-ring-Logistics#!/about) community! (Trainee+)`,
          `-# Click the button Below to begin.`,
        ].join('\n'),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(VERIFY_PANEL_IDS.VERIFY).setLabel('Verify / Update my roles').setStyle(ButtonStyle.Primary),
      ),
    );

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
