import { readFileSync } from 'node:fs';
import { Op } from 'sequelize';
import { initDatabase, sequelize } from '../lib/database/connections';
import { LegacyTokens, UserData } from '../lib/database/models';
import { claimLegacyTokens } from '../lib/legacyTokens';

const args = process.argv.slice(2);
const commit = args.includes('--commit');
const file = args.find((arg) => !arg.startsWith('--'));
if (!file) {
  console.error('Usage: bun src/scripts/importLegacyTokens.ts <file.csv> [--commit]');
  process.exit(1);
}

const ROBLOX_USERNAME = /^[A-Za-z0-9_]{3,20}$/;
const entries = new Map<string, { username: string; amount: number }>();
const skipped: string[] = [];
const duplicates: string[] = [];

const lines = readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
lines.forEach((line, index) => {
  if (!line.trim()) return;
  const [rawName = '', rawAmount = ''] = line.split(',').map((part) => part.trim());
  const amount = Number(rawAmount);
  if (!ROBLOX_USERNAME.test(rawName) || !Number.isInteger(amount) || amount < 0) {
    skipped.push(`line ${index + 1}: ${line}`);
    return;
  }
  const key = rawName.toLowerCase();
  const existing = entries.get(key);
  if (existing) {
    duplicates.push(`${rawName}: ${existing.amount} and ${amount}, keeping ${Math.max(existing.amount, amount)}`);
    existing.amount = Math.max(existing.amount, amount);
    return;
  }
  entries.set(key, { username: rawName, amount });
});

interface UsernameLookup {
  requestedUsername: string;
  id: number;
  name: string;
}

async function lookUpUsernames(usernames: string[]): Promise<UsernameLookup[]> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames, excludeBannedUsers: false }),
    });
    if (response.status === 429 && attempt < 6) {
      await Bun.sleep(attempt * 10_000);
      continue;
    }
    if (!response.ok) throw new Error(`Roblox username lookup failed: ${response.status} ${await response.text()}`);
    return ((await response.json()) as { data: UsernameLookup[] }).data;
  }
}

const byRobloxId = new Map<string, { username: string; amount: number }>();
const unresolved = new Set(entries.keys());
const names = [...entries.values()].map((entry) => entry.username);
for (let i = 0; i < names.length; i += 100) {
  for (const found of await lookUpUsernames(names.slice(i, i + 100))) {
    const key = found.requestedUsername.toLowerCase();
    const entry = entries.get(key);
    if (!entry) continue;
    unresolved.delete(key);
    const robloxId = String(found.id);
    const existing = byRobloxId.get(robloxId);
    if (existing) {
      duplicates.push(
        `${existing.username} and ${entry.username} are the same Roblox account (${robloxId}), keeping ${Math.max(existing.amount, entry.amount)}`,
      );
      existing.amount = Math.max(existing.amount, entry.amount);
      continue;
    }
    byRobloxId.set(robloxId, { username: entry.username, amount: entry.amount });
  }
}
const section = (title: string, items: string[]) => {
  if (items.length === 0) return;
  console.log(`\n${title} (${items.length}):`);
  for (const item of items) console.log(`  ${item}`);
};
console.log(`\n${commit ? 'COMMIT' : 'DRY RUN (nothing is written; add --commit to import)'}`);
section('Skipped lines (not a valid username and whole number)', skipped);
section(
  'Usernames Roblox did not recognise (renamed or deleted; fix the CSV and run again)',
  [...unresolved].map((key) => entries.get(key)!.username),
);
section('Duplicates', duplicates);

const robloxIds = [...byRobloxId.keys()];
const linkedUsers = await UserData.findAll({ where: { robloxId: { [Op.in]: robloxIds } } });
const linked = new Map(linkedUsers.map((user) => [user.robloxId as string, user]));

const [[{ exists: tableExists }]] = (await sequelize.query(`SELECT to_regclass('public.legacy_tokens') IS NOT NULL AS exists`)) as [
  [{ exists: boolean }],
  unknown,
];
const alreadyImported = new Map(
  tableExists ? (await LegacyTokens.findAll({ where: { robloxId: { [Op.in]: robloxIds } } })).map((row) => [row.robloxId, row]) : [],
);

const toInsert = robloxIds.filter((id) => !alreadyImported.has(id));
const changedSinceImport = robloxIds.filter((id) => {
  const row = alreadyImported.get(id);
  return row && row.amount !== byRobloxId.get(id)!.amount;
});
const payNow = robloxIds.filter((id) => linked.has(id) && !alreadyImported.get(id)?.claimedAt);

const total = (ids: string[]) => ids.reduce((sum, id) => sum + byRobloxId.get(id)!.amount, 0);
console.log(`\nRows in CSV:             ${entries.size + duplicates.length + skipped.length}`);
console.log(`Roblox accounts found:    ${byRobloxId.size} (${total(robloxIds)} tokens)`);
console.log(`New rows to store:        ${toInsert.length}`);
console.log(`Already imported:         ${alreadyImported.size}`);
console.log(`Paid now (verified):      ${payNow.length} (${total(payNow)} tokens)`);
console.log(`Waiting for /verify:      ${robloxIds.length - linked.size}`);

section(
  'Already imported with a different amount (left unchanged; edit legacy_tokens by hand if needed)',
  changedSinceImport.map(
    (id) => `${byRobloxId.get(id)!.username}: stored ${alreadyImported.get(id)!.amount}, CSV says ${byRobloxId.get(id)!.amount}`,
  ),
);
section(
  'Verified members who get paid now',
  payNow.map((id) => {
    const user = linked.get(id)!;
    const { username, amount } = byRobloxId.get(id)!;
    return `${username} (Discord ${user.userId}): ${user.tokens} + ${amount} = ${user.tokens + amount} tokens`;
  }),
);

if (commit) {
  await initDatabase();
  await LegacyTokens.bulkCreate(
    toInsert.map((robloxId) => ({ robloxId, ...byRobloxId.get(robloxId)! })),
    { ignoreDuplicates: true },
  );
  let paid = 0;
  for (const robloxId of payNow) {
    paid += await claimLegacyTokens(linked.get(robloxId)!.userId, robloxId);
  }
  console.log(`\nStored ${toInsert.length} rows and paid ${paid} tokens to ${payNow.length} verified members.`);
}

await sequelize.close();
