import { readFileSync } from 'node:fs';
import { Sequelize } from 'sequelize';

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is not set. Put your Postgres (Supabase) connection string in .env.');
}

// Supabase requires TLS. A database on this machine (local Docker) usually has none.
const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);

/**
 * Optional CA certificate for the database server, as PEM text or a path to a PEM file. Supabase's connection
 * strings are signed by its own CA (download it from Database Settings -> SSL), which Node does not trust by default.
 */
function loadCa(): string | undefined {
  const value = process.env.DATABASE_CA_CERT?.trim();
  if (!value) return undefined;
  return value.includes('BEGIN CERTIFICATE') ? value.replace(/\\n/g, '\n') : readFileSync(value, 'utf8');
}

// Certificate verification stays on: turning it off would let anyone in the network path impersonate the database.
export const sequelize = new Sequelize(url, {
  dialect: 'postgres',
  logging: false,
  dialectOptions: isLocal ? {} : { ssl: { require: true, rejectUnauthorized: true, ca: loadCa() } },
});

/** el_staff predates its department column; sync() won't add it to an existing table. */
export async function addStaffDepartmentColumn(): Promise<void> {
  await sequelize.query('ALTER TABLE el_staff ADD COLUMN IF NOT EXISTS "department" VARCHAR(255)');
}

/**
 * Creates any missing tables (never drops or alters existing ones) and turns on Row Level Security.
 *
 * Supabase exposes every table in the `public` schema through its auto-generated API. RLS with no
 * policies shuts that door; the bot connects as the table owner, which RLS does not restrict.
 */
export async function initDatabase(): Promise<void> {
  await sequelize.sync();
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS pending_verifications (
      state TEXT PRIMARY KEY,
      discord_id TEXT NOT NULL,
      expires_at TIMESTAMPTZ
    )
  `);
  await sequelize.query('ALTER TABLE pending_verifications ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ');
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS verified_users (
      discord_id TEXT PRIMARY KEY,
      roblox_id TEXT NOT NULL,
      roblox_username TEXT NOT NULL,
      oauth_state TEXT
    )
  `);
  await sequelize.query('ALTER TABLE verified_users ADD COLUMN IF NOT EXISTS oauth_state TEXT');
  await sequelize.query('ALTER TABLE pending_verifications ENABLE ROW LEVEL SECURITY');
  await sequelize.query('ALTER TABLE verified_users ENABLE ROW LEVEL SECURITY');
  await sequelize.query('GRANT USAGE ON SCHEMA public TO service_role');
  await sequelize.query(
    'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pending_verifications, public.verified_users TO service_role',
  );
  await sequelize.query("NOTIFY pgrst, 'reload schema'");
  // sync() never alters existing tables, so the one-account-per-Roblox-ID rule is added here. NULLs (unverified
  // members) do not conflict. If this fails, duplicate robloxId rows already exist and must be cleaned up by hand.
  await sequelize
    .query('CREATE UNIQUE INDEX IF NOT EXISTS users_roblox_id_unique ON users ("robloxId")')
    .catch((error) => console.error('Could not enforce unique Roblox IDs; fix duplicate users.robloxId rows:', error));
  await sequelize.query('ALTER TABLE token_logs ADD COLUMN IF NOT EXISTS "amount" INTEGER');
  await addStaffDepartmentColumn();
  // The exam time limit was removed; drop its columns if an earlier version created them.
  await sequelize.query('ALTER TABLE exam_attempts DROP COLUMN IF EXISTS "expiresAt", DROP COLUMN IF EXISTS "bonusIndexes"');
  // One open exam attempt per member per exam, so a double-clicked panel can't start two.
  await sequelize.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS exam_attempts_one_open ON exam_attempts ("userId", "examId") WHERE status = 'in_progress'`,
  );
  for (const model of Object.values(sequelize.models)) {
    await sequelize.query(
      `ALTER TABLE ${sequelize.getQueryInterface().quoteIdentifier(String(model.getTableName()))} ENABLE ROW LEVEL SECURITY`,
    );
  }
}
