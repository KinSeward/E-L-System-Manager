import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type {
  APIContainerComponent,
  Attachment,
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  GuildMember,
  Message,
  ModalSubmitInteraction,
} from 'discord.js';
import type { Transaction } from 'sequelize';
import { CHANNELS, ROLES } from '../constants';
import { BuildLog, LogAssistant, TokenLog, UserData } from '../database/models';
import { dmUser, type GuildCommandInteraction, sendToChannel } from '../discord';
import { parseReviewId, reviewId, type ReviewAction } from './reviewIds';
import { FOOTER_TEXT } from '../embeds';
import { recordEvent, recordEvents } from '../events';

// Shared pieces of the token log and build log review flow. The /logging commands post a Components V2 container with
// the review buttons inside it; the handlers in src/interaction-handlers act on the clicks. Everything a handler needs
// is in the custom ID or the database, so pending logs can still be reviewed after a restart.

export type ReviewInteraction = ButtonInteraction<'cached'> | ModalSubmitInteraction<'cached'>;

export const BUILD_LOG_MAX_REWARD = 1000;

export interface BuildTier {
  name: string;
  reward: number;
}

export const BUILD_TIERS: Readonly<Record<string, BuildTier>> = {
  SMALL: { name: 'Small Build (10–40 deployables)', reward: 5 },
  MEDIUM: { name: 'Medium Build (40–60 deployables)', reward: 10 },
  LARGE: { name: 'Large Build (61–80 deployables)', reward: 15 },
  MAJOR: { name: 'Major Build (81–100 deployables)', reward: 20 },
  EXCEPTIONAL: { name: 'Exceptional Build (101+ deployables)', reward: 25 },
};

export function getBuildTier(code: string): BuildTier | undefined {
  return Object.hasOwn(BUILD_TIERS, code) ? BUILD_TIERS[code] : undefined;
}


export const BUILD_TIER_CHOICES = Object.entries(BUILD_TIERS).map(([value, { name }]) => ({ name, value }));

/** Component id of the "Reward" text on a review message, so "Edit Amount" can find and replace it. */
export const REWARD_TEXT_ID = 100;

// ---------------------------------------------------------------------------------------------------------------------
// Routing and permissions

/** The keyId for a handler's parse(), or null when the interaction is not this action or not from a cached guild. */
export function matchReview(interaction: ButtonInteraction | ModalSubmitInteraction, action: ReviewAction): string | null {
  if (!interaction.inCachedGuild()) return null;
  return parseReviewId(interaction.customId, action);
}

export function canReviewTokenLogs(member: GuildMember) {
  return member.roles.cache.has(ROLES.HR);
}

export function canReviewBuildLogs(member: GuildMember) {
  return member.roles.cache.has(ROLES.HR) || member.roles.cache.has(ROLES.BUILD_LOG_REVIEWER);
}

export async function replyEphemeral(interaction: ReviewInteraction, content: string) {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => console.log('Failed to reply to log review'));
}

// ---------------------------------------------------------------------------------------------------------------------
// Claims: deleting the pending row decides who reviewed it. Approvals run claim + payout in one transaction, so a
// failure rolls the claim back instead of leaving a log deleted but unpaid.

/**
 * Locks and returns the pending token log, or null if it is already gone. The row lock makes a concurrent
 * review (or edit) wait until this transaction ends. Pair with deleteLog() in the same transaction.
 */
export async function lockTokenLog(keyId: string, transaction: Transaction): Promise<TokenLog | null> {
  return TokenLog.findOne({ where: { keyId }, transaction, lock: transaction.LOCK.UPDATE });
}

/** Locks and returns the pending build log. Its amount is the one paid, since "Edit Amount" is blocked by the lock. */
export async function lockBuildLog(keyId: string, transaction: Transaction): Promise<BuildLog | null> {
  return BuildLog.findOne({ where: { keyId }, transaction, lock: transaction.LOCK.UPDATE });
}

export async function claimTokenLog(keyId: string, transaction?: Transaction): Promise<boolean> {
  return (await TokenLog.destroy({ where: { keyId }, transaction })) > 0;
}

export async function claimBuildLog(keyId: string, transaction?: Transaction): Promise<boolean> {
  return (await BuildLog.destroy({ where: { keyId }, transaction })) > 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Assistants: up to three members credited on a log. Each is paid the same reward as the submitter on approval.

/** The optional user options on both /logging log subcommands. */
export const ASSISTANT_OPTIONS = ['assistant-1', 'assistant-2', 'assistant-3'] as const;

/** The assistants picked in the command, without bots, the submitter, or duplicates. */
export function assistantsFromOptions(interaction: GuildCommandInteraction): string[] {
  const ids = ASSISTANT_OPTIONS.map((name) => interaction.options.getUser(name))
    .filter((user) => user !== null && !user.bot && user.id !== interaction.user.id)
    .map((user) => user!.id);
  return [...new Set(ids)];
}

export function assistantsText(userIds: string[]) {
  return userIds.length > 0 ? userIds.map((id) => `<@${id}>`).join(', ') : 'N/A';
}

export async function saveAssistants(keyId: string, userIds: string[]) {
  if (userIds.length > 0) await LogAssistant.bulkCreate(userIds.map((userId) => ({ keyId, userId })));
}

export async function getAssistants(keyId: string): Promise<string[]> {
  return (await LogAssistant.findAll({ where: { keyId } })).map((row) => row.userId);
}

/** Reads and deletes a log's assistants. Call it only after winning the claim, so they are paid at most once. */
export async function takeAssistants(keyId: string, transaction?: Transaction): Promise<string[]> {
  const userIds = (await LogAssistant.findAll({ where: { keyId }, transaction })).map((row) => row.userId);
  await LogAssistant.destroy({ where: { keyId }, transaction });
  return userIds;
}

/** Credits each assistant. Runs inside the approval transaction; send the DMs afterwards with dmAssistants(). */
export async function payAssistants(userIds: string[], amount: number, transaction: Transaction) {
  for (const userId of userIds) {
    const [user] = await UserData.findOrCreate({ where: { userId }, transaction });
    await user.increment({ tokens: amount, totaltokens: amount }, { transaction });
  }
}

/**
 * Records an approval for the stats dashboard: one log_approved for the submitter and one tokens_awarded per assistant.
 * Runs inside the approval transaction. `submittedAt` is the pending row's createdAt, read before the claim deleted it.
 */
export async function recordApproval(
  log: { keyId: string; userId: string; createdAt: Date },
  logType: 'token' | 'build',
  reviewerId: string,
  amount: number,
  assistants: string[],
  transaction: Transaction,
  extra: Record<string, unknown> = {},
) {
  await recordEvents(
    [
      {
        kind: 'log_approved',
        actorId: reviewerId,
        subjectId: log.userId,
        amount,
        refId: log.keyId,
        meta: { logType, submittedAt: log.createdAt.toISOString(), assistants: assistants.length, ...extra },
      },
      ...assistants.map((userId) => ({
        kind: 'tokens_awarded' as const,
        actorId: reviewerId,
        subjectId: userId,
        amount,
        refId: log.keyId,
        meta: { source: 'assist', logType },
      })),
    ],
    transaction,
  );
}

/** Records a denial for the stats dashboard. Call after winning the claim, in the same transaction. */
export async function recordDenial(
  log: { keyId: string; userId: string; createdAt: Date },
  logType: 'token' | 'build',
  reviewerId: string,
  reason: string,
  extra: Record<string, unknown> = {},
  transaction?: Transaction,
) {
  await recordEvent(
    'log_denied',
    {
      actorId: reviewerId,
      subjectId: log.userId,
      refId: log.keyId,
      meta: { logType, submittedAt: log.createdAt.toISOString(), reason, ...extra },
    },
    transaction,
  );
}

/** DMs each assistant. Call after the approval transaction commits. */
export async function dmAssistants(client: Client, userIds: string[], dm: string) {
  for (const userId of userIds) await dmUser(client, userId, dm);
}

/** True when the attachment is an image (by its content type). */
export function isImage(attachment: Attachment) {
  return attachment.contentType?.startsWith('image/') ?? false;
}

/** How many extra evidence attachments (beyond the first) a log command accepts. */
export const EXTRA_ATTACHMENT_COUNT = 3;

/** The extra `<name>-2`, `<name>-3`, ... attachments that were provided. */
export function extraAttachments(interaction: ChatInputCommandInteraction, name: string): Attachment[] {
  const found: Attachment[] = [];
  for (let i = 2; i <= EXTRA_ATTACHMENT_COUNT + 1; i++) {
    const a = interaction.options.getAttachment(`${name}-${i}`);
    if (a) found.push(a);
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// Components

/** The action rows that go at the bottom of a log's review container. */
export function reviewButtons(kind: 'tokenlog' | 'buildlog', keyId: string): ActionRowBuilder<ButtonBuilder>[] {
  if (kind === 'tokenlog') {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(reviewId('tokenlog-accept', keyId)).setLabel('Accept').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(reviewId('tokenlog-deny', keyId)).setLabel('Deny').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(reviewId('tokenlog-thread', keyId)).setLabel('Open a discussion').setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(reviewId('tokenlog-amount', keyId)).setLabel('Edit Amount').setStyle(ButtonStyle.Secondary),
      ),
    ];
  }
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(reviewId('buildlog-accept', keyId)).setLabel('Accept').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(reviewId('buildlog-deny', keyId)).setLabel('Deny').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(reviewId('buildlog-thread', keyId)).setLabel('Open a discussion').setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(reviewId('buildlog-amount', keyId)).setLabel('Edit Amount').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

export function rewardText(amount: number) {
  return `**Reward**\n${amount} tokens`;
}

export function denyReasonModal(customId: string, title: string) {
  const reason = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel('Reason for Denial')
    .setStyle(TextInputStyle.Paragraph)
    .setMinLength(1)
    .setMaxLength(200)
    .setPlaceholder('Please provide a reason for the denial.')
    .setRequired(true);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reason));
}

export function amountModal(customId: string, current: number, title = 'Edit Build Log Reward') {
  const amount = new TextInputBuilder()
    .setCustomId('amount')
    .setLabel(`Tokens to award (1-${BUILD_LOG_MAX_REWARD})`)
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(4)
    .setValue(String(current))
    .setRequired(true);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(amount));
}

/** A whole number from 1 to BUILD_LOG_MAX_REWARD, or null. */
export function parseAmount(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return amount >= 1 && amount <= BUILD_LOG_MAX_REWARD ? amount : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing the review message

function reviewContainer(message: Message): APIContainerComponent | null {
  const top = message.components[0];
  return top?.type === ComponentType.Container ? top.toJSON() : null;
}

/** Removes the buttons from a review message and shows who accepted or denied it. */
export async function markReviewed(message: Message, accepted: boolean, reviewerId: string, reason?: string) {
  const container = reviewContainer(message);
  if (!container) {
    console.log(`Review message ${message.id} has no container to update`);
    return;
  }
  const outcome = `**${accepted ? 'ACCEPTED' : 'DENIED'}** by <@${reviewerId}>${reason ? `\n**Reason:** ${reason}` : ''}`;
  container.components = container.components.filter((component) => component.type !== ComponentType.ActionRow);
  const footerIndex = container.components.findIndex(
    (component) => component.type === ComponentType.TextDisplay && component.content === `-# ${FOOTER_TEXT}`,
  );
  const outcomeComponent = { type: ComponentType.TextDisplay as const, content: outcome };
  if (footerIndex === -1) container.components.push(outcomeComponent);
  else container.components.splice(footerIndex, 0, outcomeComponent);
  container.accent_color = accepted ? 0x79d638 : 0xd93737;
  await message.edit({ components: [container] }).catch((error) => console.error('Failed to update review message', error));
}

/** Replaces the review message's "Reward" line with the new amount. */
export async function setRewardLine(message: Message, amount: number) {
  const container = reviewContainer(message);
  if (!container) return;
  container.components = container.components.map((component) =>
    component.type === ComponentType.TextDisplay && component.id === REWARD_TEXT_ID
      ? { ...component, content: rewardText(amount) }
      : component,
  );
  await message.edit({ components: [container] }).catch((error) => console.error('Failed to update log reward', error));
}

// ---------------------------------------------------------------------------------------------------------------------
// Transaction log

/** Posts the outcome to the token transactions channel. */
export async function logTransaction(
  interaction: ReviewInteraction,
  keyId: string,
  accentColor: number,
  title: string,
  lines: string[],
  messageUrl?: string,
) {
  const container = new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ${title}`),
      new TextDisplayBuilder().setContent(`Action performed by <@${interaction.user.id}>`),
      ...lines.map((line) => new TextDisplayBuilder().setContent(line)),
    );
  if (messageUrl) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`[Jump to log](${messageUrl})`));
  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${FOOTER_TEXT}\n-# ID: ${keyId.replaceAll('-', '')}`));

  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  }).catch((error) => console.error('Failed to log token transaction', error));
}
