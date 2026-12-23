// Every Roblox call the bot makes goes through this file.
//
// Open Cloud (API key) does everything it supports: reading users, reading and changing group roles.
// The account cookie is used for exactly one thing Open Cloud cannot do: removing a member from the group.
// Other groups (the main group, other departments) are only ever read, through public endpoints.
import { setTimeout as sleep } from 'node:timers/promises';
import { configureServer, fetchApi } from 'rozod';
import { deleteGroupsGroupidUsersUserid, getGroupsGroupidRoles, getGroupsGroupidRolesRolesetidUsers } from 'rozod/endpoints/groupsv1';
import { getUsersUseridGroupsRoles } from 'rozod/endpoints/groupsv2';
import { postUsernamesUsers } from 'rozod/endpoints/usersv1';
import {
  getCloudV2GroupsGroupIdMemberships,
  getCloudV2GroupsGroupIdRoles,
  getCloudV2UsersUserId,
  postCloudV2GroupsGroupIdMembershipsMembershipIdAssignRole,
  postCloudV2GroupsGroupIdMembershipsMembershipIdUnassignRole,
} from 'rozod/opencloud/v2/cloud';
import { ROBLOX_GROUP_ID } from './constants';

const GROUP = String(ROBLOX_GROUP_ID);

let hasCookie = false;

/** Reads the credentials from the environment. Call once at startup. */
export function configureRoblox(): void {
  const cloudKey = process.env.ROBLOX_CLOUD_KEY || undefined;
  const cookie = process.env.ROBLOX_COOKIE || undefined;
  hasCookie = cookie !== undefined;
  configureServer({ cloudKey, cookies: cookie });
  if (!cloudKey) console.log('ROBLOX_CLOUD_KEY is not set: Roblox lookups and rank changes will fail.');
  if (!cookie) console.log('ROBLOX_COOKIE is not set: members cannot be exiled automatically.');
}

export interface RobloxUser {
  id: string;
  name: string;
  displayName: string;
}

export async function getRobloxUser(userId: string | number): Promise<RobloxUser> {
  const user = await fetchApi(getCloudV2UsersUserId, { user_id: String(userId) }, { throwOnError: true });
  return { id: user.id, name: user.name, displayName: user.displayName };
}

/** Looks up a Roblox account by username (public endpoint, case-insensitive). Returns null if no such account exists. */
export async function getRobloxUserByName(username: string): Promise<{ id: string; name: string } | null> {
  const response = await fetchApi(
    postUsernamesUsers,
    { body: { usernames: [username], excludeBannedUsers: false } },
    { throwOnError: true },
  );
  const user = response.data[0];
  return user ? { id: String(user.id), name: user.name } : null;
}

interface GroupRole {
  /** Resource path, e.g. `groups/33827364/roles/123`. */
  path: string;
  rank: number;
}

const ROLE_CACHE_MS = 10 * 60 * 1000;
const roleCache = new Map<string, { roles: GroupRole[]; fetchedAt: number }>();

async function getGroupRoles(group = GROUP): Promise<GroupRole[]> {
  const cached = roleCache.get(group);
  if (cached && Date.now() - cached.fetchedAt < ROLE_CACHE_MS) return cached.roles;
  const roles: GroupRole[] = [];
  let pageToken: string | undefined;
  do {
    const page = await fetchApi(getCloudV2GroupsGroupIdRoles, { group_id: group, maxPageSize: 20, pageToken }, { throwOnError: true });
    for (const role of page.groupRoles) {
      // The group also has hidden extra roles (Developer, Tester, The Director) that share rank 1
      // with Suspended. They are not part of the rank ladder, so they are left out. Roblox marks
      // them `private`, a field RoZod's types do not list yet.
      if (!(role as { private?: boolean }).private) roles.push({ path: role.path, rank: role.rank });
    }
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  roleCache.set(group, { roles, fetchedAt: Date.now() });
  return roles;
}

/**
 * Makes one uncached Open Cloud call with the API key, for the health check. Throws if the key is missing,
 * expired, revoked, or no longer allowed to read the group.
 */
export async function checkCloudKey(): Promise<void> {
  if (!process.env.ROBLOX_CLOUD_KEY) throw new Error('ROBLOX_CLOUD_KEY is not set');
  await fetchApi(getCloudV2GroupsGroupIdRoles, { group_id: GROUP, maxPageSize: 1 }, { throwOnError: true });
}

interface Membership {
  /** Last segment of the membership path, needed for role changes. */
  id: string;
  rolePath: string;
}

async function getMembership(userId: string | number, group = GROUP): Promise<Membership | null> {
  const page = await fetchApi(
    getCloudV2GroupsGroupIdMemberships,
    { group_id: group, filter: `user == 'users/${userId}'`, maxPageSize: 1 },
    { throwOnError: true },
  );
  const membership = page.groupMemberships[0];
  if (!membership) return null;
  return { id: membership.path.split('/').pop() ?? '', rolePath: membership.role };
}

/** The member's rank number (1-255) in the E&L group, or 0 if they are not in it. */
export async function getRankInGroup(userId: string | number): Promise<number> {
  const membership = await getMembership(userId);
  if (!membership) return 0;
  const roles = await getGroupRoles();
  return roles.find((role) => role.path === membership.rolePath)?.rank ?? 0;
}

/**
 * Every Roblox group the user is in, as group ID -> rank number. Uses the public groups endpoint rather
 * than Open Cloud, because the Open Cloud key is only authorised for the E&L group.
 */
export async function getGroupRanks(userId: string | number): Promise<Map<number, number>> {
  const response = await fetchApi(
    getUsersUseridGroupsRoles,
    { userId: Number(userId), includeLocked: true, includeNotificationPreferences: false, discoveryType: 0 },
    { throwOnError: true },
  );
  return new Map(response.data.map((membership) => [membership.group.id, membership.role.rank]));
}

/** Retries a Roblox call that failed (usually a 429 rate limit), waiting 2s, 4s, 8s, ... between tries. */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts) throw err;
      await sleep(2000 * 2 ** attempt);
    }
  }
}

export interface RankedUser {
  robloxId: string;
  name: string;
  rank: number;
}

/**
 * Everyone in any group whose rank is between min and max (inclusive). Uses the public groups endpoints, so it works
 * for groups the bot has no rank or API access in.
 */
export async function listMembersInRankRange(groupId: number, min: number, max: number): Promise<RankedUser[]> {
  const { roles } = await withRetry(() => fetchApi(getGroupsGroupidRoles, { groupId, includePrivate: false }, { throwOnError: true }));
  const users: RankedUser[] = [];
  for (const role of roles.filter((role) => role.rank >= min && role.rank <= max)) {
    let cursor: string | undefined;
    do {
      const page = await withRetry(() =>
        fetchApi(
          getGroupsGroupidRolesRolesetidUsers,
          { groupId, roleSetId: role.id, limit: 100, cursor, sortOrder: 'Asc' },
          { throwOnError: true },
        ),
      );
      for (const user of page.data) users.push({ robloxId: String(user.userId), name: user.username, rank: role.rank });
      cursor = page.nextPageCursor || undefined;
      if (cursor) await sleep(500); // these public endpoints rate-limit hard; space the pages out
    } while (cursor);
  }
  return users;
}

export interface GroupMember {
  robloxId: string;
  /** Rank number (1-255); 0 if the member's role is not on the rank ladder (one of the hidden roles). */
  rank: number;
}

/** Every member of the E&L group with their rank. Pages through the whole group, so it is slow on large groups. */
export async function listGroupMembers(): Promise<GroupMember[]> {
  const roles = await getGroupRoles();
  const rankByPath = new Map(roles.map((role) => [role.path, role.rank]));
  const members: GroupMember[] = [];
  let pageToken: string | undefined;
  do {
    const page = await fetchApi(
      getCloudV2GroupsGroupIdMemberships,
      { group_id: GROUP, maxPageSize: 100, pageToken },
      { throwOnError: true },
    );
    for (const membership of page.groupMemberships) {
      const robloxId = membership.user.split('/').pop();
      if (robloxId) members.push({ robloxId, rank: rankByPath.get(membership.role) ?? 0 });
    }
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return members;
}

/** Moves a member to the role with the given rank number. `groupId` defaults to the E&L group. */
export async function setRank(userId: string | number, rank: number, groupId: number = ROBLOX_GROUP_ID): Promise<void> {
  const group = String(groupId);
  const roles = await getGroupRoles(group);
  const target = roles.find((role) => role.rank === rank);
  if (!target) throw new Error(`Group ${groupId} has no role with rank ${rank}`);
  const membership = await getMembership(userId, group);
  if (!membership) throw new Error(`Roblox user ${userId} is not in group ${groupId}`);
  if (membership.rolePath === target.path) return;
  const params = { group_id: group, membership_id: membership.id };
  // Give the new role first so the member is never left without one.
  await fetchApi(
    postCloudV2GroupsGroupIdMembershipsMembershipIdAssignRole,
    { ...params, body: { role: target.path } },
    { throwOnError: true },
  );
  await fetchApi(
    postCloudV2GroupsGroupIdMembershipsMembershipIdUnassignRole,
    { ...params, body: { role: membership.rolePath } },
    { throwOnError: true },
  );
}

/** Moves a member up (positive) or down (negative) by a number of roles, ordered by rank. */
export async function changeRank(userId: string | number, change: number): Promise<void> {
  const ranks = (await getGroupRoles()).map((role) => role.rank).sort((a, b) => a - b);
  const current = ranks.indexOf(await getRankInGroup(userId));
  const target = ranks[current + change];
  if (current < 0 || target === undefined) throw new Error(`Cannot change the rank of Roblox user ${userId} by ${change}`);
  await setRank(userId, target);
}

/** Whether exile() can work at all (ROBLOX_COOKIE is set). */
export function canExile(): boolean {
  return hasCookie;
}

/**
 * Removes a member from the group. Returns false (after logging why) when that is not possible,
 * so callers can ask a human to do it instead.
 */
export async function exile(userId: string | number): Promise<boolean> {
  if (!hasCookie) return false;
  try {
    await fetchApi(deleteGroupsGroupidUsersUserid, { groupId: ROBLOX_GROUP_ID, userId: Number(userId) }, { throwOnError: true });
    return true;
  } catch (err) {
    console.log(`Error exiling Roblox user ${userId}: ${err}`);
    return false;
  }
}
