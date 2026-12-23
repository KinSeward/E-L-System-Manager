import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

const args = process.argv.slice(2);
const commit = args.includes('--commit');
if (args.some((arg) => arg !== '--commit') || args.filter((arg) => arg === '--commit').length > 1) {
  console.error('Usage: bun run db:migrate [--commit]');
  process.exit(1);
}

const sourceUrl = process.env.DATABASE_URL;
const targetUrl = process.env.NEW_DATABASE_URL;
if (!sourceUrl || !targetUrl) {
  throw new Error('Set DATABASE_URL (source) and NEW_DATABASE_URL (destination) in your local .env.');
}

interface Connection {
  args: string[];
  env: NodeJS.ProcessEnv;
  endpoint: string;
}

function connection(urlValue: string): Connection {
  const url = new URL(urlValue);
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('Database URLs must use the postgres or postgresql protocol.');
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!url.hostname || !database) throw new Error('Database URL must include a host and database name.');

  const env = { ...process.env };
  env.PGPASSWORD = decodeURIComponent(url.password);
  env.PGSSLMODE = url.searchParams.get('sslmode') || process.env.PGSSLMODE || 'verify-full';

  return {
    args: [
      '--host',
      url.hostname,
      '--port',
      url.port || '5432',
      '--username',
      decodeURIComponent(url.username),
      '--dbname',
      database,
      '--no-password',
    ],
    env,
    endpoint: `${decodeURIComponent(url.username)}@${url.hostname.toLowerCase()}:${url.port || '5432'}/${database}`,
  };
}

const source = connection(sourceUrl);
const target = connection(targetUrl);
if (source.endpoint === target.endpoint) {
  throw new Error('Source and destination point to the same database; migration cancelled.');
}

function startProcess(command: string, commandArgs: string[], env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  return spawn(command, commandArgs, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

function waitForProcess(child: ChildProcessWithoutNullStreams, command: string): Promise<void> {
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-12_000);
  });

  return new Promise((resolvePromise, rejectPromise) => {
    child.once('error', (error) => rejectPromise(new Error(`Could not start ${command}: ${error.message}`)));
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`${command} failed${signal ? ` (${signal})` : ` with exit code ${code}`}: ${stderr.trim()}`));
      }
    });
  });
}

async function dumpSchema(): Promise<string> {
  const child = startProcess(
    'pg_dump',
    [...source.args, '--schema-only', '--schema=public', '--no-owner', '--no-privileges'],
    source.env,
  );
  const result = await Promise.all([waitForProcess(child, 'pg_dump'), new Response(child.stdout).text()]);
  return result[1];
}

async function restoreDatabase(): Promise<void> {
  const dump = startProcess(
    'pg_dump',
    [...source.args, '--format=custom', '--schema=public', '--no-owner', '--no-privileges'],
    source.env,
  );
  const restore = startProcess(
    'pg_restore',
    [
      ...target.args,
      '--clean',
      '--if-exists',
      '--exit-on-error',
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
    ],
    target.env,
  );

  const dumpExit = waitForProcess(dump, 'pg_dump');
  const restoreExit = waitForProcess(restore, 'pg_restore');
  const streamCopy = pipeline(dump.stdout, restore.stdin);
  const results = await Promise.allSettled([dumpExit, restoreExit, streamCopy]);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
}

let temporaryDirectory: string | undefined;
try {
  let caCertificatePath: string | undefined;
  const caCertificate = process.env.DATABASE_CA_CERT?.trim();
  if (caCertificate?.includes('BEGIN CERTIFICATE')) {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'database-migration-'));
    caCertificatePath = join(temporaryDirectory, 'database-ca.crt');
    await writeFile(caCertificatePath, caCertificate.replace(/\\n/g, '\n'), { mode: 0o600 });
  } else if (caCertificate) {
    caCertificatePath = resolve(caCertificate);
  }
  if (caCertificatePath) {
    source.env.PGSSLROOTCERT = caCertificatePath;
    target.env.PGSSLROOTCERT = caCertificatePath;
  }

  const schema = await dumpSchema();
  const tableCount = [...schema.matchAll(/^CREATE TABLE public\./gm)].length;
  if (tableCount === 0) throw new Error('No tables were found in the source public schema.');

  console.log(`${commit ? 'COMMIT' : 'DRY RUN'}: found ${tableCount} public tables in the source database.`);
  if (!commit) {
    console.log('No changes were made. Run `bun run db:migrate --commit` to replace matching destination tables and restore the source tables.');
  } else {
    console.warn('Restoring will replace destination objects included in the source dump.');
    await restoreDatabase();
    console.log(`Migration completed: restored ${tableCount} public tables.`);
  }
} finally {
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
}
