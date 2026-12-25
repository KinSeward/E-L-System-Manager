import { setTimeout as sleep } from 'node:timers/promises';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import type { Guild, GuildMember, Role } from 'discord.js';
import { Op } from 'sequelize';
import { rolebinds } from './config';
import { CHANNELS, GUILD_ID, ROLES } from './constants';
import { Suspended, UserData, VerifyDrive } from './database/models';
import { dmUser, sendToChannel } from './discord';
import { recordEvent } from './events';
import * as roblox from './roblox';
import { requestKick } from './kickRequests';

export const VERIFY_DRIVE_DAYS = 7;
const HOUR_MS = 60 * 60 * 1000;
const PING_INTERVAL_MS = 12 * HOUR_MS;
const FINAL_WARNING_MS = 24 * HOUR_MS;
const PING_SLACK_MS = 10 * 60 * 1000;
const MIN_KICK_RANK = 2;
export const PROTECTED_MIN_RANK = 7;

const UNVERIFIED_ROLE_NAME = 'Unverified';
const VERIFY_CHANNEL_URL = `https://discord.com/channels/${GUILD_ID}/${CHANNELS.VERIFICATION}`;

export const VERIFY_DRIVE_BUTTONS = { CONFIRM: 'verifydrive-confirm', CANCEL: 'verifydrive-cancel' } as const;

const OPEN_STATUSES = ['staged', 'active', 'awaiting_confirm', 'running'];

/** The drive that is staged, running or waiting for confirmation, if there is one. */
export async function getOpenDrive(): Promise<VerifyDrive | null> {
  return VerifyDrive.findOne({ where: { status: { [Op.in]: OPEN_STATUSES } }, order: [['createdAt', 'DESC']] });
}

async function getDriveRole(guild: Guild, drive: VerifyDrive): Promise<Role | null> {
  return guild.roles.cache.get(drive.unverifiedRoleId) ?? (await guild.roles.fetch(drive.unverifiedRoleId).catch(() => null));
}

/** Non-bot members with the E&L role who have no linked Roblox account. Fetches the whole member list. */
export async function findUnverifiedElMembers(guild: Guild): Promise<GuildMember[]> {
  const members = await guild.members.fetch();
  const el = members.filter((member) => !member.user.bot && member.roles.cache.has(ROLES.EL));
  if (el.size === 0) return [];
  const linked = await UserData.findAll({
    where: { userId: { [Op.in]: [...el.keys()] }, robloxId: { [Op.ne]: null } },
    attributes: ['userId'],
  });
  const verified = new Set(linked.map((row) => row.userId));
  return [...el.values()].filter((member) => !verified.has(member.id));
}

/** Gives the Unverified role to every unverified E&L member and takes it off anyone it no longer applies to. */
export async function syncUnverifiedRole(guild: Guild, drive: VerifyDrive): Promise<GuildMember[]> {
  const role = await getDriveRole(guild, drive);
  if (!role) throw new Error(`Unverified role ${drive.unverifiedRoleId} no longer exists`);
  const unverified = await findUnverifiedElMembers(guild);
  const unverifiedIds = new Set(unverified.map((member) => member.id));
  for (const member of unverified) {
    if (member.roles.cache.has(role.id)) continue;
    await member.roles.add(role, 'Verification drive: not verified').catch((err) => {
      console.log(`Error giving Unverified role to ${member.id}: ${err}`);
    });
  }
  for (const member of role.members.values()) {
    if (unverifiedIds.has(member.id)) continue;
    await member.roles.remove(role, 'Verification drive: verified or no longer in E&L').catch((err) => {
      console.log(`Error removing Unverified role from ${member.id}: ${err}`);
    });
  }
  return unverified;
}

async function pingUnverified(guild: Guild, drive: VerifyDrive): Promise<void> {
  const deadline = Math.floor(drive.deadline.getTime() / 1000);
  await sendToChannel(guild, CHANNELS.VERIFICATION, {
    content:
      `<@&${drive.unverifiedRoleId}> **You have not verified with the bot yet.**\n` +
      `Press **Verify** on the panel in this channel to link your Roblox account. ` +
      `Anyone who still has this role on <t:${deadline}:F> (<t:${deadline}:R>) will be removed from Engineering & Logistics and the Roblox group.`,
    allowedMentions: { roles: [drive.unverifiedRoleId] },
  });
}

async function dmMembers(guild: Guild, members: GuildMember[], text: string): Promise<number> {
  let sent = 0;
  for (const member of members) {
    if (await dmUser(guild.client, member.id, text)) sent++;
    // Spaced out so a few hundred DMs don't look like spam to Discord.
    await sleep(1000);
  }
  return sent;
}

async function dmFinalWarnings(guild: Guild, drive: VerifyDrive, members: GuildMember[]): Promise<number> {
  const deadline = Math.floor(drive.deadline.getTime() / 1000);
  const text =
    `**Engineering & Logistics:** you still haven't verified with the bot. ` +
    `If you don't verify by <t:${deadline}:F> (<t:${deadline}:R>), you will be removed from E&L and the Roblox group.\n` +
    `Verify here: ${VERIFY_CHANNEL_URL}`;
  return dmMembers(guild, members, text);
}

export interface PurgePlan {
  /** Unverified E&L members who lose their roles. */
  discord: GuildMember[];
  /** Group members (rank 2-6) with no linked account, who are demoted and queued for a manual kick. */
  group: roblox.GroupMember[];
  /** Group members with no linked account who are protected by rank, for manual review. */
  protectedUnlinked: roblox.GroupMember[];
}

/** Works out who the purge would remove, from fresh data. */
export async function buildPurgePlan(guild: Guild): Promise<PurgePlan> {
  const discord = await findUnverifiedElMembers(guild);
  const groupMembers = await roblox.listGroupMembers();
  const linkedRows = await UserData.findAll({ where: { robloxId: { [Op.ne]: null } }, attributes: ['robloxId'] });
  const linked = new Set(linkedRows.map((row) => row.robloxId));
  const suspendedRows = await Suspended.findAll({ attributes: ['robloxId'] });
  const suspended = new Set(suspendedRows.map((row) => row.robloxId).filter((id): id is string => !!id));
  const unlinked = groupMembers.filter((member) => !linked.has(member.robloxId) && !suspended.has(member.robloxId));
  return {
    discord,
    group: unlinked.filter((member) => member.rank >= MIN_KICK_RANK && member.rank < PROTECTED_MIN_RANK),
    protectedUnlinked: unlinked.filter((member) => member.rank >= PROTECTED_MIN_RANK),
  };
}

function describeMember(member: GuildMember): string {
  return `${member.user.username} (${member.id})`;
}

function planFile(plan: PurgePlan, name: string): AttachmentBuilder {
  const lines = [
    `Unverified E&L members who lose their roles (${plan.discord.length}):`,
    ...plan.discord.map(describeMember),
    '',
    `Roblox group members queued for manual removal: not linked, rank ${MIN_KICK_RANK}-${PROTECTED_MIN_RANK - 1} (${plan.group.length}):`,
    ...plan.group.map((member) => `${member.robloxId} (rank ${member.rank})`),
    '',
    `Not linked but protected (rank ${PROTECTED_MIN_RANK}+), not queued for removal; check by hand (${plan.protectedUnlinked.length}):`,
    ...plan.protectedUnlinked.map((member) => `${member.robloxId} (rank ${member.rank})`),
  ];
  return new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), { name });
}

export function previewButtons(driveId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${VERIFY_DRIVE_BUTTONS.CONFIRM}:${driveId}`).setLabel('Confirm removal').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`${VERIFY_DRIVE_BUTTONS.CANCEL}:${driveId}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
  );
}

/** Posts the deadline preview with Confirm / Cancel buttons and moves the drive to awaiting_confirm. */
async function postPreview(guild: Guild, drive: VerifyDrive): Promise<void> {
  const plan = await buildPurgePlan(guild);
  const buttons = previewButtons(drive.id);
  const message = await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
    content:
      `**Verification drive deadline reached.** An admin has to confirm before anything is removed.\n` +
      `- **${plan.discord.length}** unverified E&L members will lose the E&L and rank roles\n` +
      `- **${plan.group.length}** Roblox group members (rank ${MIN_KICK_RANK}-${PROTECTED_MIN_RANK - 1}) with no linked account will be demoted to Suspended and queued for a manual kick\n` +
      `- **${plan.protectedUnlinked.length}** group members at rank ${PROTECTED_MIN_RANK}+ aren't linked; they are protected and won't be kicked\n` +
      `The lists are worked out again when Confirm is pressed, so anyone who verifies before then is spared.`,
    files: [planFile(plan, `verify-drive-${drive.id}-preview.txt`)],
    components: [buttons],
    allowedMentions: { parse: [] },
  });
  await drive.update({ status: 'awaiting_confirm', previewMessageId: message.id });
}

/** Run by the hourly job. */
export async function tickVerifyDrive(guild: Guild): Promise<void> {
  const drive = await VerifyDrive.findOne({ where: { status: { [Op.in]: ['staged', 'active'] } }, order: [['createdAt', 'DESC']] });
  if (!drive) return;
  if (drive.status === 'staged') {
    // Role only: no pings, DMs or deadline until an admin runs /admin verify-drive ping.
    await syncUnverifiedRole(guild, drive);
    return;
  }
  const now = Date.now();
  if (now >= drive.deadline.getTime()) {
    await postPreview(guild, drive);
    return;
  }
  const unverified = await syncUnverifiedRole(guild, drive);
  if (unverified.length === 0) return;
  if (!drive.lastPingAt || now - drive.lastPingAt.getTime() >= PING_INTERVAL_MS - PING_SLACK_MS) {
    await pingUnverified(guild, drive);
    await drive.update({ lastPingAt: new Date() });
  }
  if (!drive.warnedAt && drive.deadline.getTime() - now <= FINAL_WARNING_MS) {
    // Marked first, so a crash halfway through doesn't DM everyone a second time.
    await drive.update({ warnedAt: new Date() });
    const sent = await dmFinalWarnings(guild, drive, unverified);
    await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
      content: `Verification drive: final 24-hour warning DMed to ${sent} of ${unverified.length} unverified E&L members (the rest have DMs closed).`,
    });
  }
}

export type StartResult = { ok: true; drive: VerifyDrive; unverified: number } | { ok: false; message: string };

export async function startVerifyDrive(guild: Guild, startedBy: string): Promise<StartResult> {
  const open = await getOpenDrive();
  if (open) return { ok: false, message: `A verification drive is already open. Use \`/admin verify-drive status\` to see it.` };

  let role = guild.roles.cache.find((r) => r.name === UNVERIFIED_ROLE_NAME);
  if (!role) {
    role = await guild.roles.create({ name: UNVERIFIED_ROLE_NAME, mentionable: true, reason: 'Verification drive' });
  } else if (!role.mentionable) {
    await role.setMentionable(true, 'Verification drive pings this role');
  }

  // The deadline column can't be null, so a staged drive holds a placeholder; the real deadline is set when the first
  // ping starts the countdown (pingVerifyDrive).
  const drive = await VerifyDrive.create({
    startedBy,
    deadline: new Date(Date.now() + VERIFY_DRIVE_DAYS * 24 * HOUR_MS),
    unverifiedRoleId: role.id,
    status: 'staged',
  });
  const unverified = await syncUnverifiedRole(guild, drive);
  await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
    content: `Verification drive set up by <@${startedBy}>: ${unverified.length} unverified E&L members were given ${role}. Nobody has been pinged yet; the countdown starts with \`/admin verify-drive ping\`.`,
    allowedMentions: { parse: [] },
  }).catch((err) => console.log(`Failed to log verification drive start: ${err}`));
  return { ok: true, drive, unverified: unverified.length };
}

export type PingResult = { ok: true; drive: VerifyDrive; unverified: number; startedCountdown: boolean } | { ok: false; message: string };

/**
 * Pings the Unverified role now. On a staged drive this also starts the 7-day countdown; on a running one it is an
 * extra ping, and the 12-hour pings carry on from it.
 */
export async function pingVerifyDrive(guild: Guild, pingedBy: string): Promise<PingResult> {
  const drive = await getOpenDrive();
  if (!drive) return { ok: false, message: 'No verification drive is set up. Run `/admin verify-drive start` first.' };
  if (drive.status !== 'staged' && drive.status !== 'active') {
    return { ok: false, message: 'The deadline has already passed; use the Confirm / Cancel preview in the transactions channel.' };
  }
  const startedCountdown = drive.status === 'staged';
  if (startedCountdown) {
    // Claimed with a conditional update so two admins pinging at once can't start the countdown twice.
    const [claimed] = await VerifyDrive.update(
      { status: 'active', deadline: new Date(Date.now() + VERIFY_DRIVE_DAYS * 24 * HOUR_MS) },
      { where: { id: drive.id, status: 'staged' } },
    );
    if (claimed === 0) return { ok: false, message: 'Someone else just started the countdown.' };
    await drive.reload();
  }
  const unverified = await syncUnverifiedRole(guild, drive);
  if (unverified.length === 0) {
    return { ok: true, drive, unverified: 0, startedCountdown };
  }
  await pingUnverified(guild, drive);
  await drive.update({ lastPingAt: new Date() });
  if (startedCountdown) {
    const deadline = Math.floor(drive.deadline.getTime() / 1000);
    await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
      content: `Verification drive countdown started by <@${pingedBy}>: ${unverified.length} unverified E&L members pinged. Deadline <t:${deadline}:F>.`,
      allowedMentions: { parse: [] },
    }).catch((err) => console.log(`Failed to log verification drive countdown: ${err}`));

    const text =
    `**Engineering & Logistics:** you have not verified in Engineering & Logistics! .\n` +
    `Press **Verify** on the panel in the verification channel before <t:${deadline}:F> (<t:${deadline}:R>), ` +
    `or you will be removed from Engineering & Logistics and the Roblox group.\n` +
    `Verify here: ${VERIFY_CHANNEL_URL}`;
    const role = await getDriveRole(guild, drive);
    if (!role) throw new Error(`Unverified role ${drive.unverifiedRoleId} no longer exists`);
    const members = [...role.members.values()].filter((member) => !member.user.bot);
    void dmMembers(guild, members, text)
      .then((sent) => console.log(`Verification drive ${drive.id}: sent initial DMs to ${sent} of ${members.length} members`))
      .catch((err) => console.error(`Failed to send initial DMs for verification drive ${drive.id}:`, err));
  }
  return { ok: true, drive, unverified: unverified.length, startedCountdown };
}

/** Cancels the drive and deletes the Unverified role, which takes it off everyone. */
export async function cancelVerifyDrive(guild: Guild, drive: VerifyDrive): Promise<void> {
  await drive.update({ status: 'cancelled' });
  const role = await getDriveRole(guild, drive);
  await role?.delete('Verification drive cancelled').catch((err) => console.log(`Error deleting Unverified role: ${err}`));
}

export interface PurgeResult {
  rolesRemoved: number;
  roleFailures: string[];
  demoted: number;
  kickFailures: string[];
  protectedUnlinked: number;
}

/** Removes unverified members from E&L and the group. The caller must have claimed the drive (status running). */
export async function executePurge(guild: Guild, drive: VerifyDrive): Promise<PurgeResult> {
  const plan = await buildPurgePlan(guild);
  const removeIds = new Set([ROLES.EL, ...(rolebinds['Remove'] ?? []), drive.unverifiedRoleId]);

  let rolesRemoved = 0;
  const roleFailures: string[] = [];
  for (const member of plan.discord) {
    const roles = member.roles.cache.filter((role) => removeIds.has(role.id));
    try {
      await member.roles.remove(roles, 'Verification drive: did not verify');
      rolesRemoved++;
    } catch (err) {
      console.log(`Error removing roles from ${member.id}: ${err}`);
      roleFailures.push(describeMember(member));
    }
  }

  let demoted = 0;
  const kickFailures: string[] = [];
  for (const member of plan.group) {
    const outcome = await requestKick({
      robloxId: member.robloxId,
      previousRank: member.rank,
      reason: 'Unverified member removed by verification drive',
    });
    if (outcome.demoted) demoted++;
    else kickFailures.push(`${member.robloxId} (rank ${member.rank})`);
    await sleep(250);
  }

  await drive.update({ status: 'done' });
  await recordEvent('verify_drive_finished', {
    actorId: drive.startedBy,
    refId: String(drive.id),
    meta: { rolesRemoved, kicked: demoted, failures: roleFailures.length + kickFailures.length },
  });
  const role = await getDriveRole(guild, drive);
  await role?.delete('Verification drive finished').catch((err) => console.log(`Error deleting Unverified role: ${err}`));

  const failures = [
    ...(roleFailures.length ? [`Could not remove roles from (${roleFailures.length}):`, ...roleFailures, ''] : []),
    ...(kickFailures.length ? [`Could not demote and queue for removal (${kickFailures.length}):`, ...kickFailures] : []),
  ];
  await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
    content:
      `**Verification drive finished.** Removed roles from ${rolesRemoved} unverified E&L members and queued ${demoted} unlinked members for manual Roblox group removal after demotion to Suspended.` +
      (failures.length ? ` ${roleFailures.length + kickFailures.length} failed; see the attached list.` : ''),
    files: [
      planFile(plan, `verify-drive-${drive.id}-removed.txt`),
      ...(failures.length
        ? [new AttachmentBuilder(Buffer.from(failures.join('\n'), 'utf8'), { name: `verify-drive-${drive.id}-failures.txt` })]
        : []),
    ],
    allowedMentions: { parse: [] },
  }).catch((err) => console.log(`Failed to log verification drive result: ${err}`));

  return { rolesRemoved, roleFailures, demoted, kickFailures, protectedUnlinked: plan.protectedUnlinked.length };
}

/** Takes the Unverified role off a member who just verified. Never throws. */
export async function clearUnverifiedRole(guild: Guild, userId: string): Promise<void> {
  try {
    const drive = await getOpenDrive();
    if (!drive) return;
    const member = await guild.members.fetch(userId);
    if (member.roles.cache.has(drive.unverifiedRoleId)) await member.roles.remove(drive.unverifiedRoleId, 'Verified');
  } catch (err) {
    console.log(`Error clearing Unverified role from ${userId}: ${err}`);
  }
}
