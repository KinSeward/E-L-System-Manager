import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
} from 'discord.js';
import type { ButtonInteraction, Client, Message, ModalSubmitInteraction } from 'discord.js';
import { extname } from 'node:path';
import { UniqueConstraintError, type Transaction } from 'sequelize';
import { CHANNELS, GUILD_ID } from '../constants';
import { sequelize } from '../database/connections';
import { ExamAttempt, ExamWrittenAnswer, UserData, type ExamQuestionSlot, TraineeTicker } from '../database/models';
import { sendToChannel } from '../discord';
import { syncMemberRoles } from '../../features/user/update';
import { FOOTER_TEXT } from '../embeds';
import { recordEvent } from '../events';
import { isAdmin, isDeveloper, isHR, NO_PERMISSION } from '../permissions';
import { getRankInGroup, getRobloxUser, setRank } from '../roblox';
import { getExam } from './registry';
import { OPTION_LETTERS, type LoadedExam, type OptionLetter } from './types';
import { ACCENT, GREEN, RED, renderStatus, separator, shuffle, text, unix, v2, type ExamPayload } from './ui';
import {
  buildWrittenModal,
  createWrittenRows,
  getWrittenRows,
  gradeWritten,
  isWrittenPhase,
  renderAnswerForReview,
  renderReviewPost,
  renderWrittenPrompt,
  WRITTEN_INPUT_ID,
  type ReviewDecision,
  type WrittenSubmission,
} from './written';

// One exam attempt = one DM message. Every step (each question, the cancel confirmation, the result) edits that
// message. Progress lives in exam_attempts and the button custom IDs, so an exam survives a restart.
// Exams with a written section continue in the same message after the multiple choice (see written.ts).

/** How long the "Confirm cancel" button stays up before the question comes back. */
const CONFIRM_MS = 5000;

const DM_CLOSED =
  'I could not DM you. Please allow direct messages from server members (right-click the server → Privacy Settings) and try again.';

// ---------------------------------------------------------------------------------------------------------------------
// Custom IDs: `exam:<action>:<attemptId>:<questionIndex>`, plus `:<expiresAtMs>` on the confirm button.

const ANSWER_ACTIONS = ['a', 'b', 'c', 'd'] as const;
const ACTIONS = new Set<string>([...ANSWER_ACTIONS, 'back', 'cancel', 'confirm', 'write']);
export type ExamAction = (typeof ANSWER_ACTIONS)[number] | 'back' | 'cancel' | 'confirm' | 'write';

export interface ExamButton {
  action: ExamAction;
  attemptId: string;
  index: number;
  /** Only on the confirm button: when the confirmation stops being valid. */
  expiresAt: number | null;
}

function buttonId(action: ExamAction, attemptId: string, index: number, expiresAt?: number): string {
  return ['exam', action, attemptId, index, ...(expiresAt === undefined ? [] : [expiresAt])].join(':');
}

export function parseExamButton(customId: string): ExamButton | null {
  const [prefix, action, attemptId, indexText, expiresText] = customId.split(':');
  if (prefix !== 'exam' || !action || !ACTIONS.has(action) || !attemptId) return null;
  const index = Number(indexText);
  if (!Number.isInteger(index) || index < 0) return null;
  const expiresAt = expiresText === undefined ? null : Number(expiresText);
  if (action === 'confirm' && !Number.isFinite(expiresAt)) return null;
  return { action: action as ExamAction, attemptId, index, expiresAt };
}

// ---------------------------------------------------------------------------------------------------------------------
// Drawing questions

/**
 * Picks the exam's questions at random, in random order, each with its options in random order. The exam's
 * guaranteedCategories are drawn first; the rest of the slots are filled from whatever is left in the bank.
 */
export function drawQuestions(exam: LoadedExam): ExamQuestionSlot[] {
  const pool = shuffle([...exam.questionsById.values()]);
  const picked = new Set<number>();
  for (const [category, count] of Object.entries(exam.guaranteedCategories ?? {})) {
    pool
      .filter((question) => question.category === category && !picked.has(question.id))
      .slice(0, count)
      .forEach((question) => picked.add(question.id));
  }
  for (const question of pool) {
    if (picked.size >= exam.questionCount) break;
    picked.add(question.id);
  }
  return shuffle([...picked]).map((questionId) => ({ questionId, optionOrder: shuffle(OPTION_LETTERS) }));
}

function grade(exam: LoadedExam, questions: ExamQuestionSlot[], answers: (string | null)[]): number {
  return questions.filter((slot, i) => answers[i] === exam.questionsById.get(slot.questionId)?.correctAnswer).length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Rendering

/** Cancel, or with confirmUntil set, a "Confirm cancel" button valid until then. */
function cancelButton(attemptId: string, index: number, confirmUntil?: number): ButtonBuilder {
  return confirmUntil === undefined
    ? new ButtonBuilder().setCustomId(buttonId('cancel', attemptId, index)).setLabel('Cancel').setStyle(ButtonStyle.Danger)
    : new ButtonBuilder()
        .setCustomId(buttonId('confirm', attemptId, index, confirmUntil))
        .setLabel('Confirm cancel')
        .setStyle(ButtonStyle.Danger);
}

const cancelWarning = () =>
  `⚠️ **Cancel this exam?** Press **Confirm cancel** within ${CONFIRM_MS / 1000} seconds. Your answers will be lost.`;

/** The current multiple-choice question. With confirmUntil set, Cancel is swapped for a "Confirm cancel" button. */
export function renderQuestion(attempt: ExamAttempt, exam: LoadedExam, confirmUntil?: number): ExamPayload {
  const index = attempt.currentIndex;
  const slot = attempt.questions[index];
  const question = slot && exam.questionsById.get(slot.questionId);
  if (!slot || !question) throw new Error(`Exam attempt ${attempt.id} has no question ${index}`);

  const lines = [
    `**${question.question}**`,
    '',
    ...slot.optionOrder.map((key, i) => `**${OPTION_LETTERS[i]}.** ${question.options[key as OptionLetter]}`),
  ];
  const current = attempt.answers[index];
  const currentShown = current ? slot.optionOrder.indexOf(current) : -1;
  if (currentShown >= 0) lines.push('', `-# Your current answer: **${OPTION_LETTERS[currentShown]}**`);

  const answerRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(buttonId('back', attempt.id, index))
      .setEmoji('⬅️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(index === 0),
    ...ANSWER_ACTIONS.map((action, i) =>
      new ButtonBuilder()
        .setCustomId(buttonId(action, attempt.id, index))
        .setLabel(OPTION_LETTERS[i])
        .setStyle(ButtonStyle.Primary),
    ),
  );
  const cancelRow = new ActionRowBuilder<ButtonBuilder>().addComponents(cancelButton(attempt.id, index, confirmUntil));

  const container = new ContainerBuilder()
    .setAccentColor(confirmUntil === undefined ? ACCENT : RED)
    .addTextDisplayComponents(text(`### ${exam.name} — Question ${index + 1} of ${attempt.questions.length}`))
    .addSeparatorComponents(separator());

  // The upload gets a generic name: the real file name (e.g. "dockyard.png") would give the answer away.
  const imagePath = exam.imagePaths.get(question.id);
  const imageName = imagePath && `question${extname(imagePath).toLowerCase()}`;
  if (imageName) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${imageName}`)),
    );
  }

  container.addTextDisplayComponents(text(lines.join('\n')));
  if (confirmUntil !== undefined) container.addTextDisplayComponents(text(cancelWarning()));
  container
    .addActionRowComponents(answerRow, cancelRow)
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`-# ${FOOTER_TEXT}`));
  return v2(container, imagePath && imageName ? [new AttachmentBuilder(imagePath, { name: imageName })] : undefined);
}

/** Whatever the attempt is on: a multiple-choice question, or a written prompt once those are reached. */
export async function renderCurrent(attempt: ExamAttempt, exam: LoadedExam, confirmUntil?: number): Promise<ExamPayload> {
  if (!isWrittenPhase(attempt)) return renderQuestion(attempt, exam, confirmUntil);

  const index = attempt.currentIndex;
  const position = index - attempt.questions.length;
  const rows = await getWrittenRows(attempt.id);
  const question = rows[position] && exam.writtenById.get(rows[position].questionId);
  if (!question) throw new Error(`Exam attempt ${attempt.id} has no written question ${position}`);

  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(buttonId('write', attempt.id, index)).setLabel('Answer').setStyle(ButtonStyle.Primary),
    cancelButton(attempt.id, index, confirmUntil),
  );
  return renderWrittenPrompt(exam, attempt, question, position, rows.length, [buttons], confirmUntil === undefined ? undefined : cancelWarning());
}

// ---------------------------------------------------------------------------------------------------------------------
// The attempt's DM message

async function fetchDmMessage(client: Client, attempt: ExamAttempt): Promise<Message | null> {
  if (!attempt.dmMessageId) return null;
  try {
    const channel = await client.users.createDM(attempt.userId);
    return await channel.messages.fetch(attempt.dmMessageId);
  } catch {
    return null;
  }
}

/** Edits the attempt's DM message, or sends a new one (and remembers it) if the old one is gone. */
async function showInDm(client: Client, attempt: ExamAttempt, payload: ExamPayload): Promise<Message> {
  const existing = await fetchDmMessage(client, attempt);
  if (existing) return existing.edit(payload);
  const message = await client.users.send(attempt.userId, payload);
  await attempt.update({ dmChannelId: message.channelId, dmMessageId: message.id });
  return message;
}

// ---------------------------------------------------------------------------------------------------------------------
// Starting and resuming

export type OpenResult = { ok: true; message: Message; resumed: boolean } | { ok: false; reason: string };

export function findOpenAttempt(userId: string): Promise<ExamAttempt | null> {
  return ExamAttempt.findOne({ where: { userId, status: 'in_progress' } });
}

/** Creates an attempt and DMs its first question. The caller checks eligibility first. */
export async function startAttempt(client: Client, userId: string, exam: LoadedExam): Promise<OpenResult> {
  let attempt: ExamAttempt;
  try {
    attempt = await ExamAttempt.create({
      userId,
      examId: exam.id,
      questions: drawQuestions(exam),
    });
  } catch (error) {
    // A second click raced this one and already opened an attempt; show that one instead.
    if (!(error instanceof UniqueConstraintError)) throw error;
    const open = await findOpenAttempt(userId);
    if (!open) throw error;
    return resumeAttempt(client, open);
  }

  let message: Message;
  try {
    message = await client.users.send(userId, renderQuestion(attempt, exam));
  } catch (error) {
    console.log(`Could not DM exam to ${userId}: ${error}`);
    await attempt.destroy();
    return { ok: false, reason: DM_CLOSED };
  }
  await attempt.update({ dmChannelId: message.channelId, dmMessageId: message.id });
  return { ok: true, message, resumed: false };
}

/** Shows an open attempt again, at the question the member is on. */
export async function resumeAttempt(client: Client, attempt: ExamAttempt): Promise<OpenResult> {
  const exam = getExam(attempt.examId);
  if (!exam) {
    await attempt.update({ status: 'cancelled', completedAt: new Date() });
    return { ok: false, reason: 'Your open exam no longer exists, so it was cancelled. Press the button again to start a new one.' };
  }
  const resumed = await ExamAttempt.findByPk(attempt.id);
  if (!resumed || resumed.status !== 'in_progress') {
    return { ok: false, reason: 'That exam has already ended. Press the button again to start a new one.' };
  }
  try {
    const message = await showInDm(client, resumed, await renderCurrent(resumed, exam));
    return { ok: true, message, resumed: true };
  } catch (error) {
    console.log(`Could not DM resumed exam to ${resumed.userId}: ${error}`);
    return { ok: false, reason: DM_CLOSED };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Button clicks

/** Attempts showing a "Confirm cancel" button, with when it expires. Any other click clears it. */
const pendingConfirms = new Map<string, number>();

type ClickOutcome =
  | { kind: 'ignore' }
  | { kind: 'notice'; text: string }
  | { kind: 'question'; attempt: ExamAttempt; exam: LoadedExam; notice?: string }
  | { kind: 'cancelled' | 'finished'; attempt: ExamAttempt; exam: LoadedExam };

/** Loads and checks the attempt a button belongs to. Stale buttons (double-clicks) are ignored silently. */
async function loadForClick(
  button: Pick<ExamButton, 'attemptId' | 'index'>,
  userId: string,
  transaction?: Transaction,
): Promise<{ attempt: ExamAttempt; exam: LoadedExam } | Exclude<ClickOutcome, { attempt: ExamAttempt }>> {
  const attempt = await ExamAttempt.findByPk(button.attemptId, transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {});
  const exam = attempt && getExam(attempt.examId);
  if (!attempt || !exam || attempt.userId !== userId) return { kind: 'notice', text: 'This exam could not be found.' };
  if (attempt.status !== 'in_progress') return { kind: 'notice', text: 'This exam has already ended.' };
  if (button.index !== attempt.currentIndex) return { kind: 'ignore' };
  return { attempt, exam };
}

export async function handleExamClick(interaction: ButtonInteraction, button: ExamButton) {
  // The Answer button opens a modal, which has to be the interaction's first response.
  if (button.action === 'write') return showWrittenModal(interaction, button);

  await interaction.deferUpdate();
  const { client } = interaction;

  if (button.action === 'cancel') return showCancelConfirm(interaction, button);
  pendingConfirms.delete(button.attemptId);

  const outcome = await sequelize.transaction(async (transaction): Promise<ClickOutcome> => {
    const loaded = await loadForClick(button, interaction.user.id, transaction);
    if (!('attempt' in loaded)) return loaded;
    const { attempt, exam } = loaded;

    if (button.action === 'confirm') {
      if ((button.expiresAt ?? 0) < Date.now()) {
        return { kind: 'question', attempt, exam, notice: 'Too late, so the cancel was not confirmed. Your exam carries on.' };
      }
      await attempt.update({ status: 'cancelled', completedAt: new Date() }, { transaction });
      return { kind: 'cancelled', attempt, exam };
    }

    // Back and A-D only exist on multiple-choice questions.
    if (isWrittenPhase(attempt)) return { kind: 'ignore' };

    if (button.action === 'back') {
      await attempt.update({ currentIndex: Math.max(0, button.index - 1) }, { transaction });
      return { kind: 'question', attempt, exam };
    }

    // An answer. Store the bank's option key, not the shown letter, so the shuffle doesn't matter when marking.
    const slot = attempt.questions[button.index]!;
    const answers = attempt.questions.map((_, i) => attempt.answers[i] ?? null);
    answers[button.index] = slot.optionOrder[ANSWER_ACTIONS.indexOf(button.action as (typeof ANSWER_ACTIONS)[number])] ?? null;

    const nextIndex = button.index + 1;
    if (nextIndex < attempt.questions.length) {
      await attempt.update({ answers, currentIndex: nextIndex }, { transaction });
      return { kind: 'question', attempt, exam };
    }
    const score = grade(exam, attempt.questions, answers);
    const passed = score >= exam.passMark;
    if (passed && exam.writtenEnabled) {
      // On to the written section: the attempt stays open and currentIndex moves past the multiple choice.
      await attempt.update({ answers, score, currentIndex: nextIndex }, { transaction });
      await createWrittenRows(attempt, exam, transaction);
      return { kind: 'question', attempt, exam };
    }
    await attempt.update({ answers, score, status: passed ? 'passed' : 'failed', completedAt: new Date() }, { transaction });
    return { kind: 'finished', attempt, exam };
  });

  switch (outcome.kind) {
    case 'ignore':
      return;
    case 'notice':
      return notice(interaction, outcome.text);
    case 'question':
      await interaction.editReply(await renderCurrent(outcome.attempt, outcome.exam));
      if (outcome.notice) await notice(interaction, outcome.notice);
      return;
    case 'cancelled':
      await interaction.editReply(
        renderStatus(
          `${outcome.exam.name} cancelled`,
          'Your exam was cancelled and your answers were discarded. You can start a new one from the application panel whenever you like.',
          RED,
        ),
      );
      return;
    case 'finished':
      await interaction.editReply(renderStatus(`${outcome.exam.name}`, '<a:loading:1361778653788110979> Marking your exam...'));
      await interaction.editReply(await finishAttempt(client, outcome.attempt, outcome.exam));
      return;
  }
}

/** Cancel: swaps in a "Confirm cancel" button for a few seconds, then puts the question back if it wasn't pressed. */
async function showCancelConfirm(interaction: ButtonInteraction, button: ExamButton) {
  const loaded = await loadForClick(button, interaction.user.id);
  if (!('attempt' in loaded)) return loaded.kind === 'notice' ? notice(interaction, loaded.text) : undefined;
  const { attempt, exam } = loaded;

  const until = Date.now() + CONFIRM_MS;
  pendingConfirms.set(attempt.id, until);
  await interaction.editReply(await renderCurrent(attempt, exam, until));

  setTimeout(async () => {
    if (pendingConfirms.get(attempt.id) !== until) return;
    pendingConfirms.delete(attempt.id);
    const fresh = await ExamAttempt.findByPk(attempt.id);
    if (!fresh || fresh.status !== 'in_progress' || fresh.currentIndex !== attempt.currentIndex) return;
    await interaction
      .editReply(await renderCurrent(fresh, exam))
      .catch((error) => console.log(`Could not restore exam question: ${error}`));
  }, CONFIRM_MS);
}

async function notice(interaction: ButtonInteraction | ModalSubmitInteraction, content: string) {
  await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------------
// Written section

/** The Answer button on a written prompt: opens the answer modal. */
async function showWrittenModal(interaction: ButtonInteraction, button: ExamButton) {
  pendingConfirms.delete(button.attemptId);
  const loaded = await loadForClick(button, interaction.user.id);
  if (!('attempt' in loaded)) {
    if (loaded.kind === 'notice') return interaction.reply({ content: loaded.text, flags: MessageFlags.Ephemeral });
    return interaction.deferUpdate();
  }
  const { attempt } = loaded;
  if (!isWrittenPhase(attempt)) return interaction.deferUpdate();
  const total = await ExamWrittenAnswer.count({ where: { attemptId: attempt.id } });
  await interaction.showModal(buildWrittenModal(attempt.id, attempt.currentIndex, attempt.currentIndex - attempt.questions.length, total));
}

type WrittenOutcome =
  | { kind: 'notice'; text: string }
  | { kind: 'question'; attempt: ExamAttempt; exam: LoadedExam }
  | { kind: 'submitted'; attempt: ExamAttempt; exam: LoadedExam; rows: ExamWrittenAnswer[] };

/** A submitted answer modal: saves the answer, then shows the next prompt or sends the attempt for review. */
export async function handleWrittenSubmit(interaction: ModalSubmitInteraction, target: { attemptId: string; index: number }) {
  if (!interaction.isFromMessage()) {
    return interaction.reply({ content: 'This exam could not be found.', flags: MessageFlags.Ephemeral });
  }
  await interaction.deferUpdate();
  pendingConfirms.delete(target.attemptId);
  const answer = interaction.fields.getTextInputValue(WRITTEN_INPUT_ID).trim();

  const outcome = await sequelize.transaction(async (transaction): Promise<WrittenOutcome> => {
    const loaded = await loadForClick(target, interaction.user.id, transaction);
    if (!('attempt' in loaded)) {
      return { kind: 'notice', text: loaded.kind === 'notice' ? loaded.text : 'That answer was already submitted.' };
    }
    const { attempt, exam } = loaded;
    if (!isWrittenPhase(attempt)) return { kind: 'notice', text: 'That answer was already submitted.' };

    const rows = await getWrittenRows(attempt.id, transaction);
    const position = attempt.currentIndex - attempt.questions.length;
    const row = rows[position];
    if (!row) throw new Error(`Exam attempt ${attempt.id} has no written question ${position}`);
    await row.update({ answer }, { transaction });

    if (position + 1 < rows.length) {
      await attempt.update({ currentIndex: attempt.currentIndex + 1 }, { transaction });
      return { kind: 'question', attempt, exam };
    }
    await attempt.update({ currentIndex: attempt.currentIndex + 1, status: 'awaiting_review' }, { transaction });
    return { kind: 'submitted', attempt, exam, rows };
  });

  switch (outcome.kind) {
    case 'notice':
      return notice(interaction, outcome.text);
    case 'question':
      await interaction.editReply(await renderCurrent(outcome.attempt, outcome.exam));
      return;
    case 'submitted':
      await interaction.editReply(
        renderStatus(
          `${outcome.exam.name}`,
          '**Written answers submitted.**\n\nStaff will review them, and you will get a DM with your result. You do not need to do anything else.',
        ),
      );
      await postForReview(interaction.client, outcome.attempt, outcome.exam, outcome.rows);
      return;
  }
}

/** Posts a finished written section to the review channel, with each answer in a thread on the post. */
async function postForReview(client: Client, attempt: ExamAttempt, exam: LoadedExam, rows: ExamWrittenAnswer[]) {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return console.error(`Guild ${GUILD_ID} is not cached; written exam ${attempt.id} was not posted for review`);

  const submissions: WrittenSubmission[] = rows.flatMap((row) => {
    const question = exam.writtenById.get(row.questionId);
    return question ? [{ question, answer: row.answer ?? '' }] : [];
  });
  const suggestion = await gradeWritten(exam, attempt, submissions).catch((error) => {
    console.error(`Automatic marking failed for exam attempt ${attempt.id}`, error);
    return null;
  });

  try {
    const post = await sendToChannel(guild, CHANNELS.EXAM_REVIEW, {
      ...renderReviewPost(exam, attempt, suggestion),
      allowedMentions: { parse: [] },
    });
    const name = client.users.cache.get(attempt.userId)?.username ?? attempt.userId;
    const thread = await post.startThread({ name: `${exam.name} - ${name}`.slice(0, 100) });
    for (const [position, submission] of submissions.entries()) {
      await thread.send({ ...renderAnswerForReview(submission, position, submissions.length), allowedMentions: { parse: [] } });
    }
  } catch (error) {
    console.error(`Failed to post written exam ${attempt.id} for review`, error);
    await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
      content: `⚠️ The written exam of <@${attempt.userId}> (${exam.name}) could not be posted for review. Attempt ID: ${attempt.id}`,
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }
}

/** Pass or Fail on a review post (HR/admin only). Pass promotes like a normal pass; Fail starts the retry cooldown. */
export async function handleReviewDecision(
  interaction: ButtonInteraction<'cached'>,
  target: { decision: ReviewDecision; attemptId: string },
) {
  if (!isHR(interaction.member) && !isAdmin(interaction.member)) {
    return interaction.reply({ content: NO_PERMISSION, flags: MessageFlags.Ephemeral });
  }
  await interaction.deferUpdate();

  const [claimed] = await ExamAttempt.update(
    { status: target.decision === 'pass' ? 'passed' : 'failed', completedAt: new Date() },
    { where: { id: target.attemptId, status: 'awaiting_review' } },
  );
  if (!claimed) return notice(interaction, 'This exam has already been reviewed.');

  const attempt = await ExamAttempt.findByPk(target.attemptId);
  const exam = attempt && getExam(attempt.examId);
  if (!attempt || !exam) return notice(interaction, 'This exam no longer exists.');
  void recordEvent('exam_reviewed', {
    actorId: interaction.user.id,
    subjectId: attempt.userId,
    refId: attempt.id,
    meta: { examId: attempt.examId, decision: target.decision, score: attempt.score },
  });

  await interaction.editReply(renderReviewPost(exam, attempt, null, { decision: target.decision, reviewerId: interaction.user.id }));
  const result = await finishAttempt(interaction.client, attempt, exam, { reviewerId: interaction.user.id });
  await showInDm(interaction.client, attempt, result).catch((error) =>
    console.log(`Could not DM written exam result to ${attempt.userId}: ${error}`),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Results and promotion

type PromotionResult =
  { ok: true; robloxName: string; rolesSynced: boolean; dryRun?: boolean } | { ok: false; robloxName: string | null; reason: string };

/** Set when staff decided the attempt on its written section. */
interface WrittenReview {
  reviewerId: string;
}

async function promote(client: Client, attempt: ExamAttempt, exam: LoadedExam): Promise<PromotionResult> {
  if (isDeveloper(attempt.userId)) return { ok: true, robloxName: 'developer', rolesSynced: true, dryRun: true };

  const robloxId = (await UserData.findByPk(attempt.userId))?.robloxId;
  if (!robloxId) return { ok: false, robloxName: null, reason: 'They have no linked Roblox account.' };

  let robloxName: string | null = null;
  try {
    robloxName = (await getRobloxUser(robloxId)).name;
    const allowed = exam.requirements.robloxRanks;
    if (allowed) {
      const rank = await getRankInGroup(robloxId);
      if (!allowed.includes(rank)) return { ok: false, robloxName, reason: `Their E&L rank changed (to rank ${rank}) during the exam.` };
    }
    await setRank(robloxId, exam.promotion.robloxRank);
  } catch (error) {
    console.error(`Failed to promote ${attempt.userId} after passing ${exam.id}`, error);
    return { ok: false, robloxName, reason: 'The Roblox rank change failed.' };
  }

  await attempt.update({ promoted: true }).catch((error) => console.error(`Failed to mark attempt ${attempt.id} as promoted`, error));
  const guild = client.guilds.cache.get(GUILD_ID);
  const rankVisible = await waitForRank(robloxId, exam.promotion.robloxRank);
  if (!rankVisible) console.error(`Rank ${exam.promotion.robloxRank} was not visible for ${attempt.userId} after promotion; syncing anyway`);
  const rolesSynced = guild
    ? await syncMemberRoles(guild, attempt.userId, robloxId).then(
        (sync) => {
          if (!sync.meetsMainRank) console.error(`${attempt.userId} is below the main group minimum rank, so no roles were given`);
          return rankVisible && sync.meetsMainRank;
        },
        (error) => {
          console.error(`Failed to sync roles for ${attempt.userId} after promotion`, error);
          return false;
        },
      )
    : false;
  return { ok: true, robloxName, rolesSynced };
}

/** Polls until Roblox reports the member at the given rank. Returns false if it never does. */
async function waitForRank(robloxId: string | number, rank: number, attempts = 6, delayMs = 3500): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if ((await getRankInGroup(robloxId).catch(() => -1)) === rank) return true;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return false;
}

function examLine(attempt: ExamAttempt, exam: LoadedExam, review?: WrittenReview): string {
  const mc = `${exam.name}: ${attempt.score}/${attempt.questions.length}`;
  return review ? `${mc}\nWritten section reviewed by <@${review.reviewerId}>` : mc;
}

async function logPromotion(client: Client, attempt: ExamAttempt, exam: LoadedExam, result: PromotionResult, review?: WrittenReview) {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return console.error(`Guild ${GUILD_ID} is not cached; promotion of ${attempt.userId} was not logged`);
  const { rankName } = exam.promotion;
  const container = new ContainerBuilder()
    .setAccentColor(result.ok ? GREEN : RED)
    .addTextDisplayComponents(
      text(
        result.ok
          ? result.dryRun
            ? `### Dry run (developer, no rank change): ${rankName}`
            : `### Promotion: ${rankName}`
          : `### Manual promotion needed: ${rankName}`,
      ),
      text(`**User**\n<@${attempt.userId}>${result.robloxName ? ` (${result.robloxName})` : ''}`),
      text(`**Exam**\n${examLine(attempt, exam, review)}`),
      text(
        result.ok
          ? `**New rank**\n${rankName}${result.rolesSynced ? '' : '\n-# Discord roles could not be updated; they need to run /user update.'}`
          : `**Problem**\n${result.reason}\nPlease rank them to ${rankName} by hand.`,
      ),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`-# ${FOOTER_TEXT}\n-# ID: ${attempt.id.replaceAll('-', '')}`));
  await sendToChannel(guild, CHANNELS.PROMOTIONS, {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  }).catch((error) => console.error('Failed to log promotion', error));
}

/** Posts a failed attempt to the transactions (bot logs) channel, the same place token log outcomes go. */
async function logFailure(client: Client, attempt: ExamAttempt, exam: LoadedExam, retryAt: number, review?: WrittenReview) {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return console.error(`Guild ${GUILD_ID} is not cached; failed exam of ${attempt.userId} was not logged`);
  const result = review
    ? `${attempt.score}/${attempt.questions.length} multiple choice (passed); written section FAILED by <@${review.reviewerId}>`
    : `${attempt.score}/${attempt.questions.length} (needed ${exam.passMark}) -- FAILED`;
  const container = new ContainerBuilder()
    .setAccentColor(RED)
    .addTextDisplayComponents(
      text(`### ${exam.name}`),
      text(`**User**\n<@${attempt.userId}>`),
      text(`**Score**\n${result}`),
      text(`**Can retry**\n<t:${unix(retryAt)}:R>`),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`-# ${FOOTER_TEXT}\n-# ID: ${attempt.id.replaceAll('-', '')}`));
  await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  }).catch((error) => console.error('Failed to log failed exam', error));
}

/**
 * Runs once an attempt is decided (status passed/failed): after the last multiple-choice answer, or after staff review
 * of the written section. Promotes on a pass and returns the result message for the member's DM.
 */
async function finishAttempt(client: Client, attempt: ExamAttempt, exam: LoadedExam, review?: WrittenReview): Promise<ExamPayload> {
  const total = attempt.questions.length;
  const scoreLine = `You scored **${attempt.score}/${total}**${review ? ' on the multiple choice' : ''}.`;
  if (attempt.status === 'failed') {
    const retryAt = (attempt.completedAt ?? new Date()).getTime() + exam.failCooldownMs;
    await logFailure(client, attempt, exam, retryAt, review);
    const reason = review
      ? `${scoreLine} However, staff did not accept your written answers.`
      : `${scoreLine} You need ${exam.passMark}/${total} to pass.`;
    return renderStatus(
      `${exam.name}`,
      `**Result:** Unsuccessful
      \n${reason}\nYou can try again <t:${unix(retryAt)}:R>.`,
      RED,
    );
  }

  const result = await promote(client, attempt, exam);
  await logPromotion(client, attempt, exam, result, review);
  const { rankName } = exam.promotion;
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!result.ok) {
    return renderStatus(
      `${exam.name}`,
      `**Result:** Passed!
      \n${scoreLine} Your rank could not be changed automatically, so HR has been told and will promote you to **${rankName}** shortly.`,
      GREEN,
    );
  }
  if (result.dryRun) {
    return renderStatus(
      `${exam.name}`,
      `**Result:** Passed!\n\n${scoreLine} Developer dry run: you would have been promoted to **${rankName}**, but no rank was changed.`,
      GREEN,
    );
  }
  if (guild && exam.passAnnouncementChannel) {
    await sendToChannel(guild, exam.passAnnouncementChannel, {
      content: `<@${attempt.userId}> has **passed** their ${exam.name.replace(/^E&L - /, '')}! :tada: `,
    }).catch((error) => console.error(`Failed to announce ${exam.id} exam result`, error));
  }
  if (exam.clearsTraineeTicker) {
    TraineeTicker.destroy({ where: { userId: attempt.userId } }).catch((error) =>
      console.error(`Failed to remove TraineeTicker for ${attempt.userId} after passing exam`, error),
    );
  }
  return renderStatus(
    `${exam.name}`,
    `**Result:** Passed!
      \n${scoreLine} Congratulations, you have been promoted to **${rankName}**!\n` +
      (result.rolesSynced ? 'Your Discord roles have been updated.' : 'Run /user update in the server to get your new roles.'),
    GREEN,
  );
}
