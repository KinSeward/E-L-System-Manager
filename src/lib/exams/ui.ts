import { AttachmentBuilder, ContainerBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from 'discord.js';
import { randomInt } from 'node:crypto';
import { FOOTER_TEXT } from '../embeds';

// Rendering helpers shared by the exam DM (session.ts) and the written section (written.ts).

export const ACCENT = 0xa77a2a;
export const GREEN = 0x79d638;
export const RED = 0xd93737;

export interface ExamPayload {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  /** Files the components show (e.g. a question's image), uploaded with the message. */
  files?: AttachmentBuilder[];
  /**
   * Always empty: on an edit this drops the previous step's files, so a question's image doesn't stay on the next one.
   * A fresh array every time, because discord.js pushes the new files into it.
   */
  attachments: never[];
}

export function v2(container: ContainerBuilder, files?: AttachmentBuilder[]): ExamPayload {
  return { components: [container], flags: MessageFlags.IsComponentsV2, attachments: [], ...(files?.length ? { files } : {}) };
}

export const separator = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
export const text = (content: string) => new TextDisplayBuilder().setContent(content);
export const unix = (date: Date | number) => Math.floor(new Date(date).getTime() / 1000);

export function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function renderStatus(title: string, body: string, color = ACCENT): ExamPayload {
  return v2(
    new ContainerBuilder()
      .setAccentColor(color)
      .addTextDisplayComponents(text(`### ${title}`), text(body))
      .addSeparatorComponents(separator())
      .addTextDisplayComponents(text(`-# ${FOOTER_TEXT}`)),
  );
}
