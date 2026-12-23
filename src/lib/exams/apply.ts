import { ActionRowBuilder, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import type { ButtonInteraction, StringSelectMenuInteraction } from 'discord.js';
import { APPLICATION_IDS } from '../panels/applicationPanel';
import { CHANNELS } from '../constants';
import { isDeveloper } from '../permissions';
import { UserData } from '../database/models';
import { checkEligibility } from './eligibility';
import { EXAMS, getExam } from './registry';
import { findOpenAttempt, resumeAttempt, startAttempt, type OpenResult } from './session';
import type { LoadedExam } from './types';

type PanelInteraction = ButtonInteraction<'cached'> | StringSelectMenuInteraction<'cached'>;

const NOT_VERIFIED = `You need to verify before you can apply. Head to <#${CHANNELS.VERIFICATION}> and press **Verify**.`;

async function replyWith(interaction: PanelInteraction, result: OpenResult) {
  const content = result.ok
    ? `${result.resumed ? 'Your exam is waiting for you' : 'Your exam has started'} in your DMs: ${result.message.url}`
    : result.reason;
  await interaction.editReply({ content, components: [] });
}

/**
 * Shared start of both entry points: verified check, then an already open attempt is resumed instead of starting another.
 * Returns the member's UserData, or null once it has replied.
 */
async function prepare(interaction: PanelInteraction): Promise<UserData | null> {
  const [userData] = await UserData.findOrCreate({ where: { userId: interaction.user.id } });
  if (userData.robloxId === null) {
    await interaction.editReply({ content: NOT_VERIFIED, components: [] });
    return null;
  }
  const open = await findOpenAttempt(interaction.user.id);
  if (open) {
    await replyWith(interaction, await resumeAttempt(interaction.client, open));
    return null;
  }
  return userData;
}

/** Checks eligibility for one exam and starts it, or replies with why it can't start. */
async function startExam(interaction: PanelInteraction, userData: UserData, examId: string) {
  const exam = getExam(examId);
  if (!exam) {
    await interaction.editReply({ content: 'That application is no longer available.', components: [] });
    return;
  }
  const eligibility = await checkEligibility(interaction.member, userData, exam);
  if (!eligibility.ok) {
    await interaction.editReply({ content: `**${exam.name}**: ${eligibility.reason}`, components: [] });
    return;
  }
  await replyWith(interaction, await startAttempt(interaction.client, interaction.user.id, exam));
}

/**
 * A Start button. With an exam ID (`applications:start:<examId>`) only that exam is checked and started; without one
 * (the application panel's button) every exam is checked and the member picks if several qualify.
 */
export async function openApplications(interaction: ButtonInteraction<'cached'>, examId?: string) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userData = await prepare(interaction);
  if (!userData) return;
  if (examId !== undefined) {
    await startExam(interaction, userData, examId);
    return;
  }

  // Exams still being tested are left out entirely, so members don't see them listed.
  const visible = [...EXAMS.values()].filter((exam) => !exam.developersOnly || isDeveloper(interaction.user.id));
  const checks = await Promise.all(
    visible.map(async (exam) => ({ exam, eligibility: await checkEligibility(interaction.member, userData, exam) })),
  );
  const eligible = checks.filter((check) => check.eligibility.ok).map((check) => check.exam);

  if (eligible.length === 0) {
    const reasons = checks.map(({ exam, eligibility }) => `- **${exam.name}**: ${eligibility.ok ? '' : eligibility.reason}`);
    await interaction.editReply(["You can't take any applications right now.", ...reasons].join('\n'));
    return;
  }
  if (eligible.length === 1) {
    await replyWith(interaction, await startAttempt(interaction.client, interaction.user.id, eligible[0]!));
    return;
  }
  await interaction.editReply({ content: 'Which application would you like to take?', components: [examPicker(eligible)] });
}

function examPicker(exams: LoadedExam[]) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(APPLICATION_IDS.CHOOSE)
    .setPlaceholder('Choose an application')
    .addOptions(exams.map((exam) => ({ label: exam.name, description: exam.description, value: exam.id })));
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

/** The picker shown when a member qualifies for several exams. Eligibility is checked again, since time has passed. */
export async function chooseApplication(interaction: StringSelectMenuInteraction<'cached'>) {
  await interaction.update({ content: '<a:loading:1361778653788110979> Starting your exam...', components: [] });
  const userData = await prepare(interaction);
  if (!userData) return;
  await startExam(interaction, userData, interaction.values[0] ?? '');
}
