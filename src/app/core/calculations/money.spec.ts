import { describe, expect, it } from 'vitest';

import { roundMoney } from './money';

describe('roundMoney', () => {
  it('rounds half-cent ties away from zero like Postgres numeric round()', () => {
    expect(roundMoney(8.325)).toBe(8.33);
    expect(roundMoney(133.2 / 16)).toBe(8.33);
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(-8.325)).toBe(-8.33);
  });

  it('removes binary noise and keeps amounts below the tie', () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(8.324)).toBe(8.32);
  });

  it('never returns negative zero', () => {
    expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
  });

  it('returns values that cannot carry cents unchanged', () => {
    expect(roundMoney(Number.NaN)).toBeNaN();
    expect(roundMoney(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(roundMoney(1e21)).toBe(1e21);
  });
});
