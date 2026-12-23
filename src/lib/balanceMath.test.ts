import { describe, expect, test } from 'bun:test';
import { nextBalance, TOKEN_CAP } from './balanceMath';

describe('nextBalance (reject)', () => {
  test('applies a change that stays at or above zero', () => {
    expect(nextBalance(100, 25, 'reject')).toBe(125);
    expect(nextBalance(100, -100, 'reject')).toBe(0);
  });

  test('refuses a change that would go below zero', () => {
    expect(nextBalance(100, -101, 'reject')).toBeNull();
    expect(nextBalance(0, -5, 'reject')).toBeNull();
  });

  test('does not cap positive changes', () => {
    expect(nextBalance(TOKEN_CAP, 10, 'reject')).toBe(TOKEN_CAP + 10);
  });
});

describe('nextBalance (clamp)', () => {
  test('holds the result at zero instead of going negative', () => {
    expect(nextBalance(30, -50, 'clamp')).toBe(0);
  });

  test('holds the result at the cap', () => {
    expect(nextBalance(TOKEN_CAP - 5, 50, 'clamp')).toBe(TOKEN_CAP);
  });

  test('never moves a balance against the change', () => {
    // Already above the cap: a positive change leaves it alone rather than cutting it down to the cap.
    expect(nextBalance(TOKEN_CAP + 100, 10, 'clamp')).toBe(TOKEN_CAP + 100);
    // A negative change on an over-cap balance lowers it by exactly that much.
    expect(nextBalance(TOKEN_CAP + 100, -10, 'clamp')).toBe(TOKEN_CAP + 90);
  });
});
