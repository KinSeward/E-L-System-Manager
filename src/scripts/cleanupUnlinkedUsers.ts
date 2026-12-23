import { sequelize } from '../lib/database/connections';

// Removes empty `users` rows left behind by members who pressed Verify but never linked a Roblox account.
// A row counts as empty when robloxId is NULL, every counter is 0, and no other table mentions the member.
// Nothing is deleted without --commit.
const commit = process.argv.slice(2).includes('--commit');

// Every table that stores a Discord user ID, and the columns that hold it. A member with a row in any of these is kept.
const REFERENCES: [table: string, columns: string[]][] = [
  ['managerial_counts', ['userId']],
  ['suspensions', ['userId']],
  ['temp_roles', ['userId']],
  ['token_logs', ['userId']],
  ['build_logs', ['userId']],
  ['log_assistants', ['userId']],
  ['exam_attempts', ['userId']],
  ['trainee_tickers', ['userId']],
  ['job_trackers', ['userId']],
  ['medals', ['userId']],
  ['casino_accounts', ['userId']],
  ['legacy_tokens', ['claimedBy']],
  ['el_events', ['actorId', 'subjectId']],
];

const existing: [string, string[]][] = [];
for (const [table, columns] of REFERENCES) {
  const [[{ exists }]] = (await sequelize.query(`SELECT to_regclass('public.${table}') IS NOT NULL AS exists`)) as [
    [{ exists: boolean }],
    unknown,
  ];
  if (exists) existing.push([table, columns]);
}

const unused = existing.map(
  ([table, columns]) => `NOT EXISTS (SELECT 1 FROM ${table} t WHERE ${columns.map((c) => `t."${c}" = u."userId"`).join(' OR ')})`,
);
const where = ['u."robloxId" IS NULL', 'u."tokens" = 0', 'u."totaltokens" = 0', 'u."totaljobs" = 0', ...unused].join('\n    AND ');

console.log(`\n${commit ? 'COMMIT' : 'DRY RUN (nothing is deleted; add --commit to delete)'}`);

const [[{ total }]] = (await sequelize.query(`SELECT COUNT(*)::int AS total FROM users`)) as [[{ total: number }], unknown];
const [[{ junk }]] = (await sequelize.query(`SELECT COUNT(*)::int AS junk FROM users u WHERE ${where}`)) as [[{ junk: number }], unknown];
console.log(`\nRows in users:        ${total}`);
console.log(`Empty unlinked rows:  ${junk}`);

if (commit && junk > 0) {
  // Same condition as the count, so rows that gained data since then are still kept.
  const [, result] = (await sequelize.query(`DELETE FROM users u WHERE ${where}`)) as [unknown, { rowCount: number }];
  console.log(`\nDeleted ${result.rowCount} rows.`);
}

await sequelize.close();
