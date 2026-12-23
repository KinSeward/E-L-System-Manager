// Read-only tracker for the main group's Staff rank (main rank 3), for the Staff Promotions dashboard.
//
// The main group promotes and demotes Staff itself; the bot never changes a main-group rank. Each run compares who
// holds Staff now with the el_staff table (StaffTracker: everyone seen holding Staff last time) and records who
// gained it (main_staff_synced, action 'promote') and who lost it (action 'demote'), plus one main_staff_scan event
// with the counts. Departments in data/mainstaff.json are read only to say which one earns a member Staff.
//
// Rate limits: a run is a handful of paged public-endpoint reads (one per 100 Staff, plus one per 100 members of
// each department's Staff range), spaced out, each retried with backoff on 429. Nothing is looked up per member.
import { setTimeout as sleep } from 'node:timers/promises';
import type { Guild } from 'discord.js';
import { Op } from 'sequelize';
import { type StaffDepartment, staffDepartments } from './config';
import { CHANNELS, MAIN_GROUP_ID, MAIN_GROUP_STAFF_RANK } from './constants';
import { Event, StaffTracker, UserData } from './database/models';
import { sendToChannel } from './discord';
import { recordEvent, recordEvents, type EventRow } from './events';
import { listMembersInRankRange } from './roblox';

type ActiveDepartment = StaffDepartment & { minRank: number; maxRank: number };

/** Pause between Roblox listings, on top of withRetry's backoff, so a run never bursts. */
const LISTING_GAP_MS = 1000;

/** Departments that have a Staff range set (a null range means the department is ignored). */
export function activeDepartments(): ActiveDepartment[] {
  return staffDepartments.filter((dept): dept is ActiveDepartment => dept.minRank !== null && dept.maxRank !== null);
}

/** Roblox ID -> the first department (in data/mainstaff.json order) whose Staff range they are in, and their rank there. */
async function departmentRoster(): Promise<Map<string, { department: string; rank: number }>> {
  const roster = new Map<string, { department: string; rank: number }>();
  for (const dept of activeDepartments()) {
    await sleep(LISTING_GAP_MS);
    for (const member of await listMembersInRankRange(dept.groupId, dept.minRank, dept.maxRank)) {
      if (!roster.has(member.robloxId)) roster.set(member.robloxId, { department: dept.name, rank: member.rank });
    }
  }
  return roster;
}

/** Posts lines in as few messages as fit under Discord's 2000-character limit. */
async function sendLines(guild: Guild, lines: string[]): Promise<void> {
  let message = '';
  for (const line of lines) {
    const piece = line.slice(0, 1990);
    if (message && message.length + piece.length + 1 > 1990) {
      await sendToChannel(guild, CHANNELS.TRANSACTIONS, { content: message });
      message = '';
    }
    message = message ? `${message}\n${piece}` : piece;
  }
  if (message) await sendToChannel(guild, CHANNELS.TRANSACTIONS, { content: message });
}

export interface StaffChanges {
  checked: number;
  promoted: number;
  demoted: number;
  /** True on the first run after the bot stopped syncing: the table was matched to the group without recording events. */
  baseline: boolean;
}

let running = false;

/**
 * Compares the main group's Staff with el_staff, records who gained or lost Staff, and posts the changes to the
 * transactions channel. Read-only on Roblox. Skips (returns null) if a run is already in progress.
 */
export async function recordStaffChanges(guild: Guild): Promise<StaffChanges | null> {
  if (running) return null;
  running = true;
  try {
    const staff = await listMembersInRankRange(MAIN_GROUP_ID, MAIN_GROUP_STAFF_RANK, MAIN_GROUP_STAFF_RANK);
    const roster = await departmentRoster();
    const tracked = await StaffTracker.findAll();

    // An empty list with people tracked is almost certainly a Roblox hiccup, not everyone losing Staff at once.
    if (staff.length === 0 && tracked.length > 0) {
      throw new Error(`Roblox listed no main-group Staff while ${tracked.length} are tracked; not recording anyone as demoted`);
    }

    // The first run after the switch from syncing to tracking: el_staff used to mean "in a department's Staff range",
    // so matching it to the group now would otherwise look like a burst of promotions and demotions.
    const baseline = !(await Event.findOne({ where: { kind: 'main_staff_scan', meta: { mode: 'observe' } } }));

    const staffIds = new Map(staff.map((member) => [member.robloxId, member.name]));
    const trackedIds = new Map(tracked.map((row) => [row.robloxId, row]));
    const gained = staff.filter((member) => !trackedIds.has(member.robloxId));
    const lost = tracked.filter((row) => !staffIds.has(row.robloxId));

    // Keep each Staff member's department current, so a later demotion can say which department they were in.
    for (const row of tracked) {
      const department = roster.get(row.robloxId)?.department;
      if (department && staffIds.has(row.robloxId) && row.department !== department) await row.update({ department });
    }
    if (gained.length) {
      await StaffTracker.bulkCreate(
        gained.map((member) => ({ robloxId: member.robloxId, department: roster.get(member.robloxId)?.department ?? null })),
        { ignoreDuplicates: true },
      );
    }
    if (lost.length) await StaffTracker.destroy({ where: { robloxId: { [Op.in]: lost.map((row) => row.robloxId) } } });

    const summary: StaffChanges = {
      checked: staff.length,
      promoted: baseline ? 0 : gained.length,
      demoted: baseline ? 0 : lost.length,
      baseline,
    };

    if (!baseline && (gained.length || lost.length)) {
      const changedIds = [...gained.map((member) => member.robloxId), ...lost.map((row) => row.robloxId)];
      const links = await UserData.findAll({ where: { robloxId: { [Op.in]: changedIds } }, attributes: ['userId', 'robloxId'] });
      const discordFor = new Map(links.map((link) => [link.robloxId, link.userId]));
      const label = (robloxId: string, name?: string) => {
        const who = name ? `**${name}**` : `Roblox user ${robloxId}`;
        const userId = discordFor.get(robloxId);
        return userId ? `<@${userId}> (${who})` : who;
      };

      const events: EventRow[] = [];
      const lines: string[] = [];
      for (const member of gained) {
        const dept = roster.get(member.robloxId);
        events.push({
          kind: 'main_staff_synced',
          subjectId: discordFor.get(member.robloxId) ?? null,
          refId: member.robloxId,
          meta: {
            action: 'promote',
            source: 'scan',
            mainRank: MAIN_GROUP_STAFF_RANK,
            ...(dept && { department: dept.department, departmentRank: dept.rank }),
          },
        });
        lines.push(
          `${label(member.robloxId, member.name)} became Staff in the main group${dept ? ` (${dept.department} rank ${dept.rank})` : ''}.`,
        );
      }
      for (const row of lost) {
        events.push({
          kind: 'main_staff_synced',
          subjectId: discordFor.get(row.robloxId) ?? null,
          refId: row.robloxId,
          meta: { action: 'demote', source: 'scan', ...(row.department && { department: row.department }) },
        });
        lines.push(`${label(row.robloxId)} is no longer Staff in the main group${row.department ? ` (was ${row.department})` : ''}.`);
      }
      await recordEvents(events);
      await sendLines(guild, [
        `**Main-group Staff changes:** ${gained.length} promoted, ${lost.length} demoted (${staff.length} Staff now).`,
        ...lines,
      ]);
    }

    await recordEvent('main_staff_scan', {
      meta: { mode: 'observe', checked: summary.checked, promote: summary.promoted, demote: summary.demoted, baseline },
    });
    console.log(
      `Main-group Staff tracker: ${summary.checked} Staff, ${summary.promoted} promoted, ${summary.demoted} demoted` +
        (baseline ? ` (baseline: table matched to the group, ${gained.length} added, ${lost.length} removed, no events)` : ''),
    );
    return summary;
  } finally {
    running = false;
  }
}
