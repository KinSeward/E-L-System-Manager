import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import type { Transaction } from 'sequelize';
import { ExamWrittenAnswer, type ExamAttempt } from '../database/models';
import { FOOTER_TEXT } from '../embeds';
import type { LoadedExam, WrittenQuestion } from './types';
import { ACCENT, GREEN, RED, separator, shuffle, text, v2, type ExamPayload } from './ui';

export const WRITTEN_MIN_LENGTH = 100;
export const WRITTEN_MAX_LENGTH = 1500;
export const WRITTEN_INPUT_ID = 'answer';

export function writtenModalId(attemptId: string, index: number): string {
  return ['examwritten', attemptId, index].join(':');
}

export function parseWrittenModal(customId: string): { attemptId: string; index: number } | null {
  const [prefix, attemptId, indexText] = customId.split(':');
  const index = Number(indexText);
  if (prefix !== 'examwritten' || !attemptId || !Number.isInteger(index) || index < 0) return null;
  return { attemptId, index };
}

export type ReviewDecision = 'pass' | 'fail';

function reviewButtonId(decision: ReviewDecision, attemptId: string): string {
  return ['examreview', decision, attemptId].join(':');
}

export function parseReviewButton(customId: string): { decision: ReviewDecision; attemptId: string } | null {
  const [prefix, decision, attemptId] = customId.split(':');
  if (prefix !== 'examreview' || (decision !== 'pass' && decision !== 'fail') || !attemptId) return null;
  return { decision, attemptId };
}

export function isWrittenPhase(attempt: ExamAttempt): boolean {
  return attempt.currentIndex >= attempt.questions.length;
}

/** Draws the written prompts for an attempt that just passed the multiple choice. */
export async function createWrittenRows(attempt: ExamAttempt, exam: LoadedExam, transaction: Transaction): Promise<void> {
  const count = exam.written?.questionCount ?? 0;
  const drawn = shuffle([...exam.writtenById.keys()]).slice(0, count);
  await ExamWrittenAnswer.bulkCreate(
    drawn.map((questionId, position) => ({ attemptId: attempt.id, position, questionId })),
    { transaction },
  );
}

export function getWrittenRows(attemptId: string, transaction?: Transaction): Promise<ExamWrittenAnswer[]> {
  return ExamWrittenAnswer.findAll({ where: { attemptId }, order: [['position', 'ASC']], transaction });
}

export function buildWrittenModal(attemptId: string, index: number, position: number, total: number): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(writtenModalId(attemptId, index))
    .setTitle(`Written question ${position + 1} of ${total}`)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId(WRITTEN_INPUT_ID)
          .setLabel('Your answer')
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(WRITTEN_MIN_LENGTH)
          .setMaxLength(WRITTEN_MAX_LENGTH)
          .setPlaceholder('Explain step by step what you would do and why.')
          .setRequired(true),
      ),
    );
}

/** One written prompt in the exam DM. `rows` holds the Answer and Cancel buttons (built by session.ts). */
export function renderWrittenPrompt(
  exam: LoadedExam,
  attempt: ExamAttempt,
  question: WrittenQuestion,
  position: number,
  total: number,
  rows: ActionRowBuilder<ButtonBuilder>[],
  warning?: string,
): ExamPayload {
  const container = new ContainerBuilder()
    .setAccentColor(warning ? RED : ACCENT)
    .addTextDisplayComponents(text(`### ${exam.name} — Written ${position + 1} of ${total}`))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(
      text(
        [
          position === 0
            ? `You passed the multiple choice with **${attempt.score}/${attempt.questions.length}**. Last step: answer ${total} scenario${total === 1 ? '' : 's'} in your own words. Staff will mark them before you are promoted.\n`
            : '',
          `-# ${question.category}`,
          `**${question.prompt}**`,
          '',
          `-# Press **Answer** to type your answer (${WRITTEN_MIN_LENGTH}–${WRITTEN_MAX_LENGTH} characters). You can't change it once it's submitted.`,
        ]
          .filter((line, i) => i !== 0 || line)
          .join('\n'),
      ),
    );
  if (warning) container.addTextDisplayComponents(text(warning));
  container
    .addActionRowComponents(...rows)
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`-# ${FOOTER_TEXT}`));
  return v2(container);
}

// ---------------------------------------------------------------------------------------------------------------------
// Automatic marking (not built yet)

export interface WrittenGrade {
  verdict: ReviewDecision;
  reasoning: string;
}

export interface WrittenSubmission {
  question: WrittenQuestion;
  answer: string;
}

/**
 * The seam for automatic marking. Return a verdict to show staff a suggested result next to the Pass/Fail buttons,
 * or null to leave it entirely to staff. Staff still make the final decision either way.
 * TODO: call an LLM with each prompt, its rubric and the member's answer.
 */
export async function gradeWritten(
  _exam: LoadedExam,
  _attempt: ExamAttempt,
  _submissions: WrittenSubmission[],
): Promise<WrittenGrade | null> {
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Staff side

const quote = (value: string) =>
  value
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

/** The review post: summary plus Pass/Fail buttons, or the verdict once a reviewer has decided. Answers go in its thread. */
export function renderReviewPost(
  exam: LoadedExam,
  attempt: ExamAttempt,
  grade: WrittenGrade | null,
  decided?: { decision: ReviewDecision; reviewerId: string },
): ExamPayload {
  const container = new ContainerBuilder()
    .setAccentColor(decided ? (decided.decision === 'pass' ? GREEN : RED) : ACCENT)
    .addTextDisplayComponents(
      text(`### Written review: ${exam.name}`),
      text(`**User**\n<@${attempt.userId}>`),
      text(`**Multiple choice**\n${attempt.score}/${attempt.questions.length} (passed)`),
      text('**Written answers**\nIn the thread on this message. Check each answer against its rubric.'),
    );
  if (grade) {
    container.addTextDisplayComponents(
      text(`**Suggested result (automatic)**\n${grade.verdict === 'pass' ? 'Pass' : 'Fail'}: ${grade.reasoning}`),
    );
  }
  if (decided) {
    container.addTextDisplayComponents(
      text(
        `**Result**\n${decided.decision === 'pass' ? 'Passed' : 'Failed'} by <@${decided.reviewerId}> <t:${Math.floor(Date.now() / 1000)}:R>`,
      ),
    );
  } else {
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(reviewButtonId('pass', attempt.id)).setLabel('Pass').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(reviewButtonId('fail', attempt.id)).setLabel('Fail').setStyle(ButtonStyle.Danger),
      ),
    );
  }
  container
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`-# ${FOOTER_TEXT}\n-# ID: ${attempt.id.replaceAll('-', '')}`));
  return v2(container);
}

/** One answer for the review thread: the prompt, what a good answer covers, and what the member wrote. */
export function renderAnswerForReview(submission: WrittenSubmission, position: number, total: number): ExamPayload {
  const { question, answer } = submission;
  return v2(
    new ContainerBuilder()
      .setAccentColor(ACCENT)
      .addTextDisplayComponents(
        text(`### Question ${position + 1} of ${total} (${question.category})`),
        text(`**${question.prompt}**`),
        text(`**A good answer covers**\n${question.rubric.map((point) => `- ${point}`).join('\n')}`),
      )
      .addSeparatorComponents(separator())
      .addTextDisplayComponents(text(`**Their answer**\n${quote(answer)}`)),
  );
}
