import type { Transaction } from 'sequelize';
import { sequelize } from './database/connections';
import { CasinoAccount, Croupier, UserData } from './database/models';
import { nextBalance, type OverflowMode } from './balanceMath';

// Every change to a token balance or casino credit goes through here. Each helper locks the row (SELECT ... FOR
// UPDATE), applies the change to the value it just read and saves, all in one transaction. A change made from a
// value read earlier (read, await something, write it back) can silently undo another change made in between, such
// as a log approval landing during /mod change-tokens, or a withdrawal during a slots spin.

/** The id of the single casino bank row. */
export const CASINO_BANK_ID = 'BLACKJACK_CROUPIER';

export interface BalanceChange {
  /** False when the change was refused (not enough funds); nothing was written. */
  ok: boolean;
  before: number;
  after: number;
  /** after - before: what actually changed, which differs from the request when clamped. */
  applied: number;
}

function inTransaction<T>(transaction: Transaction | undefined, fn: (transaction: Transaction) => Promise<T>): Promise<T> {
  return transaction ? fn(transaction) : sequelize.transaction(fn);
}

export interface TokenOptions {
  /** Also add the change to totaltokens (lifetime earned). */
  changeTotal?: boolean;
  /** `reject` (default) refuses a change that would go below zero; `clamp` holds the result to 0..TOKEN_CAP. */
  mode?: OverflowMode;
}

/** Adds `delta` (negative to take) to a member's tokens, creating their row if needed. */
export async function adjustTokens(
  userId: string,
  delta: number,
  options: TokenOptions = {},
  transaction?: Transaction,
): Promise<BalanceChange> {
  return inTransaction(transaction, async (t) => {
    const [user] = await UserData.findOrCreate({ where: { userId }, transaction: t });
    await user.reload({ transaction: t, lock: t.LOCK.UPDATE });
    const before = user.tokens;
    const after = nextBalance(before, delta, options.mode ?? 'reject');
    if (after === null) return { ok: false, before, after: before, applied: 0 };
    const applied = after - before;
    user.tokens = after;
    if (options.changeTotal) user.totaltokens += applied;
    await user.save({ transaction: t });
    return { ok: true, before, after, applied };
  });
}

/** A change to a casino account. Every field is a delta; omitted fields are unchanged. */
export interface CasinoChange {
  /** Credits to add (negative to take). Refused if it would leave the account below zero. */
  credit?: number;
  staked?: number;
  won?: number;
  lost?: number;
  /** Change to the casino bank (communityPot), applied in the same transaction. */
  pot?: number;
}

/** Applies a casino change atomically and keeps `balance` equal to totalWon - totalLost. */
export async function adjustCasino(userId: string, change: CasinoChange, transaction?: Transaction): Promise<BalanceChange> {
  return inTransaction(transaction, async (t) => {
    const [account] = await CasinoAccount.findOrCreate({ where: { userId }, transaction: t });
    await account.reload({ transaction: t, lock: t.LOCK.UPDATE });
    const before = account.credit;
    const after = nextBalance(before, change.credit ?? 0, 'reject');
    if (after === null) return { ok: false, before, after: before, applied: 0 };
    account.credit = after;
    account.totalStaked += change.staked ?? 0;
    account.totalWon += change.won ?? 0;
    account.totalLost += change.lost ?? 0;
    account.balance = account.totalWon - account.totalLost;
    await account.save({ transaction: t });
    if (change.pot) await adjustCasinoBank(change.pot, t);
    return { ok: true, before, after, applied: after - before };
  });
}

/** Adds `delta` to the casino bank. Increment is a single UPDATE, so it needs no row lock. */
export async function adjustCasinoBank(delta: number, transaction?: Transaction): Promise<void> {
  await inTransaction(transaction, async (t) => {
    const [bank] = await Croupier.findOrCreate({ where: { croupierId: CASINO_BANK_ID }, transaction: t });
    await bank.increment('communityPot', { by: delta, transaction: t });
  });
}
