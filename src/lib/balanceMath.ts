// Pure balance arithmetic, kept apart from src/lib/balances.ts so it can be tested without a database.

/** The most tokens a staff adjustment (/mod change-tokens) can take a balance to. */
export const TOKEN_CAP = 1_000_000;

/**
 * How a change that would leave the balance out of range is handled:
 * - `reject`: a change that would go below zero is refused (spending, withdrawing, staking a bet).
 * - `clamp`: a negative change stops at 0 and a positive one stops at `cap` (staff adjustments). An account already
 *   above the cap is never cut down by a positive change.
 */
export type OverflowMode = 'reject' | 'clamp';

/** The new balance, or null when `reject` refuses the change. */
export function nextBalance(current: number, delta: number, mode: OverflowMode, cap = TOKEN_CAP): number | null {
  const raw = current + delta;
  if (mode === 'reject') return raw < 0 ? null : raw;
  if (delta < 0) return Math.max(raw, 0);
  return Math.max(Math.min(raw, cap), current);
}
