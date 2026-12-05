// Postgres numeric round() takes half-cent ties away from zero, but 8.325 is stored as 8.32499…,
// so shift the decimal string instead of multiplying the float. toFixed() uses exponents from 1e21.
export function roundMoney(value: number): number {
  const magnitude = Math.abs(value);
  if (!Number.isFinite(value) || magnitude >= 1e21) return value;

  const cents = Math.round(Number(`${magnitude.toFixed(10)}e2`));
  return cents === 0 ? 0 : (Math.sign(value) * cents) / 100;
}
