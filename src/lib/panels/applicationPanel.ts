import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import type { MessageCreateOptions } from 'discord.js';

// The application panel: a permanent message with one button. Pressing it checks which exams the member qualifies for
// and sends the exam to their DMs (src/lib/exams/apply.ts). The button carries no state, so the panel survives restarts.

export const APPLICATION_IDS = {
  START: 'applications:start',
  CHOOSE: 'applications:choose',
} as const;

/**
 * Custom ID of a button that starts one specific exam (e.g. `applications:start:trainee`), checking eligibility for that
 * exam only. Handled by the same handler as the plain Start button.
 */
export function examStartId(examId: string): string {
  return `${APPLICATION_IDS.START}:${examId}`;
}

/** The exam ID at the end of a Start button's custom ID, null for the plain button, undefined if it isn't a Start button. */
export function parseExamStartId(customId: string): string | null | undefined {
  if (customId === APPLICATION_IDS.START) return null;
  const prefix = `${APPLICATION_IDS.START}:`;
  return customId.startsWith(prefix) && customId.length > prefix.length ? customId.slice(prefix.length) : undefined;
}

export function applicationPanelMessage(): MessageCreateOptions {
  const container = new ContainerBuilder()
    .setAccentColor(0xa77a2a)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          `## C.I. Engineering & Logistics Applications`,
          `Ready for a promotion? Press the button below and your exam will be sent to your DMs. Make sure you are verified and that your DMs are open.`,
          `-# Trainees: Passing the Trainee Exam promotes you to Junior Logistics Technician automatically.`,
          `-# Logistics Technicians with 1,000 tokens: Passing the Specialist Exam promotes you to Specialist Logistics Technician.`,
        ].join('\n'),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(APPLICATION_IDS.START).setLabel('Start an application').setStyle(ButtonStyle.Primary),
      ),
    );
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
