export interface Rat { n: bigint; d: bigint }
export function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a; b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}
export function rat(n: bigint, d = 1n): Rat {
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d) || 1n;
  return { n: n / g, d: d / g };
}
export const rAdd = (a: Rat, b: Rat) => rat(a.n * b.d + b.n * a.d, a.d * b.d);
export const rMul = (a: Rat, b: Rat) => rat(a.n * b.n, a.d * b.d);
export const rDiv = (a: Rat, b: Rat) => rat(a.n * b.d, a.d * b.n);
