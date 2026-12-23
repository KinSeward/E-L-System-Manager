import type { JobCounter } from '../database/models';

export interface Duty {
  /** Shown in the /logging token-log choice list and in review messages. */
  name: string;
  /** Tokens granted when a token log for this duty is approved. */
  reward: number;
  /** Job counter bumped on approval, which drives the automatic medals. */
  counter?: JobCounter;
  /** No longer offered in /logging token-log, but kept so logs submitted before the change can still be reviewed. */
  retired?: boolean;
}

/** Every duty a member can claim with /logging token-log, keyed by its choice value. Accepted build logs go through /logging build-log. */
export const DUTIES: Readonly<Record<string, Duty>> = {
  LRS: { name: 'Large Restock', reward: 30, counter: 'RS' },
  SRS: { name: 'Small Restock', reward: 10, counter: 'RS' },
  FR1: { name: 'Fuel Restock (1,000-2,000 liters)', reward: 5, counter: 'RS' },
  FR2: { name: 'Fuel Restock (2,001-4,000 liters)', reward: 10, counter: 'RS' },
  FR3: { name: 'Fuel Restock (4,001-6,000 liters)', reward: 15, counter: 'RS' },
  FR4: { name: 'Fuel Restock (6,001+ liters)', reward: 20, counter: 'RS' },
  RMP: { name: 'Completed a Reserve Maintenance Patrol', reward: 15, counter: 'RMP' },
  RIS: { name: 'Repaired an important structure', reward: 5, counter: 'RIS' },
  TTL: { name: 'G&R Test Build', reward: 15 },
  DCR: { name: 'Deposited collected resources', reward: 5 },
  GOH: { name: 'Geothermal: prevented an overheat (clip required)', reward: 50 },
  GFR: { name: 'Geothermal: repaired fans below 75% health', reward: 10 },
  EA: { name: 'Attended an E&L event', reward: 30 },

  // Retired duties
  ME: { name: 'Completed a Mining Expedition', reward: 30, counter: 'ME', retired: true },
  BT: { name: 'Built a template', reward: 20, counter: 'BT', retired: true },
  RT: { name: 'Repaired a (or completed an unfinished) template', reward: 5, retired: true },
  RO: { name: 'Constructed a Reserve Outpost', reward: 15, retired: true },
};

export function getDuty(code: string): Duty | undefined {
  return Object.hasOwn(DUTIES, code) ? DUTIES[code] : undefined;
}

/** Slash command choices for the duty option. */
export const DUTY_CHOICES = Object.entries(DUTIES)
  .filter(([, { retired }]) => !retired)
  .map(([value, { name }]) => ({ name, value }));
