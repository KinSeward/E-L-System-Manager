// API keys for the public token API. A key looks like el_live_<43 random characters>; only its SHA-256 hash is stored,
// so a leaked database does not leak working keys. Keys are managed with /admin api-key.
import { createHash, randomBytes } from 'node:crypto';
import { ApiKey } from '../database/models';

const KEY_PREFIX = 'el_live_';
/** A revoked key keeps working for up to this long, because lookups are cached. */
export const KEY_CACHE_MS = 30_000;

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Creates a key and returns it with its row. The plain key is never stored: show it once. */
export async function createApiKey(name: string, createdBy: string): Promise<{ key: string; row: ApiKey }> {
  const key = KEY_PREFIX + randomBytes(32).toString('base64url');
  const row = await ApiKey.create({ name, createdBy, prefix: key.slice(0, KEY_PREFIX.length + 4), hash: hashKey(key) });
  return { key, row };
}

/** Revokes an active key by id. Returns the key, or null if there is no active key with that id. */
export async function revokeApiKey(id: string): Promise<ApiKey | null> {
  const row = await ApiKey.findOne({ where: { id, revokedAt: null } });
  if (!row) return null;
  await row.update({ revokedAt: new Date() });
  return row;
}

// Looking the key up on every request would cost a database round trip per call, so results are cached briefly.
const cache = new Map<string, { row: ApiKey | null; until: number }>();
const lastUsedWritten = new Map<string, number>();

/** Finds the active key for a presented secret, or null if it is unknown or revoked. */
export async function findActiveKey(presented: string): Promise<ApiKey | null> {
  if (!presented.startsWith(KEY_PREFIX) || presented.length > 128) return null;
  const hash = hashKey(presented);
  const now = Date.now();
  const cached = cache.get(hash);
  let row: ApiKey | null;
  if (cached && cached.until > now) {
    row = cached.row;
  } else {
    row = await ApiKey.findOne({ where: { hash } });
    if (cache.size > 1000) cache.clear();
    cache.set(hash, { row, until: now + KEY_CACHE_MS });
  }
  if (!row || row.revokedAt) return null;

  // lastUsedAt only helps spot unused keys, so it is written at most once a minute per key.
  if ((lastUsedWritten.get(row.id) ?? 0) < now - 60_000) {
    lastUsedWritten.set(row.id, now);
    ApiKey.update({ lastUsedAt: new Date(now) }, { where: { id: row.id } }).catch((error) =>
      console.error('Failed to record API key use', error),
    );
  }
  return row;
}

/** Reads the key from X-API-Key, or from Authorization: Bearer <key>. */
export function presentedKey(request: Request): string | null {
  const header = request.headers.get('x-api-key')?.trim();
  if (header) return header;
  const auth = request.headers.get('authorization')?.trim();
  if (auth?.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim() || null;
  return null;
}
