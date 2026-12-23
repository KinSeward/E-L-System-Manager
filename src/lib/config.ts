import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The JSON data files live in data/ at the repo root (two levels above src/lib).
const ROOT = join(__dirname, '..', '..', 'data');

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(ROOT, file), 'utf8')) as T;
}

interface MedalBase {
  id: string;
  name: string;
  roleid: string;
  tokens: number;
  emoji: string;
}

/** Earned automatically once a job counter (or seniority, in seconds) reaches a threshold. */
export interface AutoMedal extends MedalBase {
  autoearn: true;
  /** A job counter column (BT, RS, ...), or "seniority". */
  autoearnjob: string;
  autoearnjobamnt: number;
  jobprefix: string;
}

/** Awarded by hand with /mod award-medal. */
export interface ManualMedal extends MedalBase {
  autoearn: null;
  autoearnjob: null;
  autoearnjobamnt: null;
  jobprefix: null;
}

export type MedalDefinition = AutoMedal | ManualMedal;

/** Each medal is stored in config.json as a single-element array. */
export type MedalGroup = Record<string, MedalDefinition[]>;
export type MedalType = 'automedals' | 'manualmedals';

export interface BotConfig {
  guildId: string;
  clientId: string;
  medaljson: Record<MedalType, MedalGroup>;
}

export const config = readJson<BotConfig>('config.json');
export const { medaljson } = config;

export const rolebinds = readJson<Record<string, string[]>>('rolebinds.json');

export const { roleids } = readJson<{ roleids: string[] }>('medalroleids.json');
export interface GroupRolebind {
  name: string;
  groupId: number;
  roleId: string;
}

export const grouprolebinds = readJson<GroupRolebind[]>('grouprolebinds.json').filter((bind) => bind.groupId && bind.roleId);

/**
 * A department whose ranks earn Staff in the main group (the main group promotes them itself). The Staff tracker
 * (src/lib/mainStaff.ts) only uses this to record which department a new Staff member came from. A department with a
 * null range is ignored.
 */
export interface StaffDepartment {
  name: string;
  groupId: number;
  minRank: number | null;
  maxRank: number | null;
}

export const staffDepartments = readJson<{ departments: StaffDepartment[] }>('mainstaff.json').departments;

export function getMedal(type: string, id: string): MedalDefinition {
  return medaljson[type as MedalType][id][0];
}
