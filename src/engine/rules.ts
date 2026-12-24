import { tr } from '../i18n';
import {
  type Link, type Node, type Pow, type Sum, type Term, abs, allIds, asInt, asRat, children, clone, div, evalNum, factorsOf, flip, fromRat,
  has, hasDecimal, isNeg, isOne, isZero, key, linkPairs, mul, mulSign, num, plus, pow, root, same, some, sum, symbols, termsOf, tidy, withChildren,
} from './ast';
import { NoSolution, MathError } from './errors';
import { latex } from './print';
import { type Rat, gcd, rAdd, rDiv, rMul, rat } from './rational';

export interface Hit { node: Node; text: string; links?: Link[]; notes?: string[] }
export type Rule = (n: Node) => Hit | null;

const $ = (n: Node) => `$${latex(n)}$`;
export const nonZero = (n: Node): string[] => (symbols(n).size ? [tr(`Условие: $${latex(n)} \\ne 0$.`, `Condition: $${latex(n)} \\ne 0$.`)] : []);
/** Условие «n ≥ 0», если оно не выполняется само собой. */
export const nonNeg = (n: Node): string[] => {
  const always = n.t === 'abs' || (n.t === 'pow' && isEven(n.exp)) || some(n, (x) => x.t === 'sum' && x.terms.some((t) => /[±∓]/.test(t.sign)));
  return symbols(n).size && !always ? [tr(`Условие: $${latex(n)} \\ge 0$.`, `Condition: $${latex(n)} \\ge 0$.`)] : [];
};
/** Упростить до конца, не записывая шаги (для текста условий). */
export function settle(n: Node): Node {
  try {
    for (let i = 0; i < 60; i++) { const h = simplifyOnce(n); if (!h) break; n = h.node; }
  } catch { /* условие покажем как есть */ }
  return n;
}
const into = (from: Node[], to: string): Link[] => from.flatMap(allIds).map((id) => ({ from: id, to }));
const isInt = (n: Node) => asInt(n) !== null;
const isEven = (n: Node) => { const k = asInt(n); return k !== null && k % 2 === 0; };
const isNumeric = (n: Node) => n.t === 'num' || (n.t === 'div' && n.num.t === 'num' && n.den.t === 'num');

/** Разложение на числовой коэффициент и остальное: 3x/2 → 3/2 · x. */
export function coefOf(n: Node): { c: Rat; rest: Node | null } {
  if (n.t === 'num') return { c: asRat(n)!, rest: null };
  if (n.t === 'div' && !isZero(n.den)) {
    const a = coefOf(n.num), b = coefOf(n.den);
    if (b.c.n !== 0n)
      return { c: rDiv(a.c, b.c), rest: b.rest ? { ...n, num: a.rest ?? num(1), den: b.rest } : a.rest };
  }
  if (n.t === 'mul') {
    let c = rat(1n);
    const rest: Node[] = [];
    for (const f of n.factors) {
      const p = coefOf(f);
      c = rMul(c, p.c);
      if (p.rest) rest.push(p.rest);
    }
    return { c, rest: rest.length ? tidy({ ...n, factors: rest }) : null };
  }
  return { c: rat(1n), rest: n };
}
/** Коэффициент ≥ 0 и остальное → узел. */
function withCoef(c: Rat, rest: Node | null, dec: boolean): Node {
  const k = fromRat(c, dec);
  if (!rest) return k;
  if (isOne(k)) return rest;
  if (k.t === 'num') return tidy(mul([k, rest]));
  if (k.t === 'div') return tidy(div(isOne(k.num) ? rest : mul([k.num, rest]), k.den, k.id));
  return mul([k, rest]);
}

const signs: Rule = (n) => {
  if (n.t === 'mul') {
    const i = n.factors.findIndex(isNeg);
    if (i < 0) return null;
    const f = n.factors[i] as Sum;
    // два «±» в одном произведении к одному знаку не сводятся
    if (f.terms[0].sign !== '-' && n.factors.filter(isNeg).length > 1) return null;
    const fs = [...n.factors]; fs[i] = f.terms[0].node;
    const m = mul(fs, n.id);
    return { node: sum([{ sign: f.terms[0].sign, node: m }], f.id), text: tr('Выносим знак из произведения', 'Pull the sign out of the product'), links: [{ from: `${f.terms[0].node.id}.s`, to: `${m.id}.s` }] };
  }
  if (n.t === 'div') {
    for (const side of ['num', 'den'] as const) {
      const f = n[side];
      if (!isNeg(f)) continue;
      const d = { ...n, [side]: f.terms[0].node };
      return { node: sum([{ sign: f.terms[0].sign, node: d }], f.id), text: tr('Выносим знак перед дробью', 'Move the sign in front of the fraction'), links: [{ from: `${f.terms[0].node.id}.s`, to: `${n.id}.s` }] };
    }
  }
  if (n.t === 'pow' && isNeg(n.base) && isInt(n.exp)) {
    const t = n.base.terms[0], p = pow(t.node, n.exp, n.id);
    return isEven(n.exp)
      ? { node: p, text: tr('Чётная степень «съедает» знак', 'An even power removes the sign') }
      : { node: sum([{ sign: t.sign, node: p }], n.base.id), text: tr('Нечётная степень сохраняет знак', 'An odd power keeps the sign') };
  }
  if (n.t === 'root' && isNeg(n.arg) && isInt(n.index)) {
    const t = n.arg.terms[0];
    if (!isEven(n.index)) return { node: sum([{ sign: t.sign, node: root(n.index, t.node, n.id) }], n.arg.id), text: tr('Корень нечётной степени из отрицательного: выносим минус', 'Odd root of a negative: pull the minus out') };
  }
  if (n.t === 'abs' && isNeg(n.arg)) return { node: abs(n.arg.terms[0].node, n.id), text: tr('Модуль не зависит от знака', 'Absolute value ignores the sign') };
  return null;
};

const domain: Rule = (n) => {
  if (n.t === 'div' && (isZero(n.den) || (!symbols(n.den).size && Math.abs(evalNum(n.den, {})) < 1e-12 && Math.abs(evalNum(n.den, {}, -1)) < 1e-12)))
    throw new NoSolution(tr(`Деление на ноль: знаменатель $${latex(n.den)}$ равен нулю.`, `Division by zero: the denominator $${latex(n.den)}$ equals zero.`));
  if (n.t === 'root') {
    if (isZero(n.index)) throw new MathError(tr('Корня нулевой степени не бывает.', 'There is no zeroth root.'));
    if (isEven(n.index) && !symbols(n.arg).size && !some(n.arg, (x) => x.t === 'sum' && x.terms.some((t) => t.sign === '±' || t.sign === '∓')) && evalNum(n.arg, {}) < -1e-12)
      throw new NoSolution(tr(`Под корнем чётной степени стоит отрицательное число $${latex(n.arg)}$, поэтому действительных решений нет.`, `There is a negative number $${latex(n.arg)}$ under an even root, so there are no real solutions.`));
  }
  if (n.t === 'fn' && n.name === 'ln' && !symbols(n.arg).size && evalNum(n.arg, {}) <= 0)
    throw new NoSolution(tr('Логарифм определён только для положительных чисел.', 'The logarithm is defined for positive numbers only.'));
  if (n.t === 'pow' && isZero(n.base)) {
    const e = asRat(n.exp);
    if (e && e.n <= 0n) throw new NoSolution(tr('Ноль нельзя возводить в нулевую или отрицательную степень.', 'Zero cannot be raised to a zero or negative power.'));
  }
  return null;
};

const trivial: Rule = (n) => {
  if (n.t === 'mul') {
    const z = n.factors.find(isZero);
    if (z) return { node: z, text: tr('Произведение с нулём равно нулю', 'Anything times zero is zero'), links: into([n], z.id) };
    const rest = n.factors.filter((f) => !isOne(f));
    if (rest.length < n.factors.length) return { node: rest.length ? { ...n, factors: rest } : num(1), text: tr('Множитель 1 можно не писать', 'A factor of 1 can be dropped') };
  }
  if (n.t === 'sum') {
    const rest = n.terms.filter((t) => !isZero(t.node));
    if (rest.length < n.terms.length) return { node: { ...n, terms: rest }, text: tr('Ноль ничего не меняет', 'Adding zero changes nothing') };
  }
  if (n.t === 'div') {
    if (isZero(n.num)) return { node: n.num, text: tr('Ноль, делённый на ненулевое число, — ноль', 'Zero divided by a nonzero number is zero'), links: into([n.den], n.num.id), notes: nonZero(n.den) };
    if (isOne(n.den)) return { node: n.num, text: tr('Деление на 1 ничего не меняет', 'Dividing by 1 changes nothing') };
  }
  if (n.t === 'pow') {
    if (isOne(n.exp)) return { node: n.base, text: tr('Первая степень — это само число', 'The first power is the number itself') };
    if (isZero(n.exp)) return { node: num(1, n.id), text: tr('Нулевая степень равна 1', 'The zeroth power equals 1'), links: into([n], n.id), notes: nonZero(n.base) };
    if (isOne(n.base) || (isZero(n.base) && isInt(n.exp))) return { node: n.base, text: tr(`${$(n)} — это ${$(n.base)}`, `${$(n)} is ${$(n.base)}`), links: into([n.exp], n.base.id) };
  }
  if (n.t === 'root') {
    if (isOne(n.index)) return { node: n.arg, text: tr('Корень первой степени — это само число', 'The first root is the number itself') };
    if (isInt(n.index) && (isZero(n.arg) || isOne(n.arg))) return { node: n.arg, text: tr(`Корень из ${$(n.arg)} равен ${$(n.arg)}`, `The root of ${$(n.arg)} is ${$(n.arg)}`), links: into([n.index], n.arg.id).concat({ from: n.id, to: n.arg.id }) };
  }
  return null;
};

const openMinus: Rule = (n) => {
  if (n.t !== 'sum') return null;
  const i = n.terms.findIndex((t) => t.sign === '-' && t.node.t === 'sum' && t.node.terms.length > 1);
  if (i < 0) return null;
  const inner = n.terms[i].node as Sum;
  const opened = inner.terms.map((t) => ({ sign: flip(t.sign), node: t.node }));
  return {
    node: { ...n, terms: [...n.terms.slice(0, i), ...opened, ...n.terms.slice(i + 1)] },
    text: tr('Раскрываем скобки: минус перед скобкой меняет все знаки внутри', 'Open the brackets: the minus flips every sign inside'),
    links: [{ from: `${inner.id}.s`, to: `${inner.terms[0].node.id}.s` }],
  };
};

const foldMul: Rule = (n) => {
  if (n.t !== 'mul') return null;
  const nums = n.factors.filter(isNumeric);
  if (!nums.length || (nums.length === 1 && n.factors[0] === nums[0])) return null;
  const rest = n.factors.filter((f) => !isNumeric(f));
  if (nums.length === 1) {
    if (nums[0].t === 'div') return null;
    return { node: { ...n, factors: [nums[0], ...rest] }, text: tr('Ставим числовой множитель вперёд', 'Put the number in front') };
  }
  const r = fromRat(nums.map((x) => asRat(x)!).reduce(rMul), nums.some(hasDecimal));
  return { node: { ...n, factors: [r, ...rest] }, text: tr('Перемножаем числа', 'Multiply the numbers'), links: into(nums, r.t === 'div' ? r.num.id : r.id) };
};

const likeTerms: Rule = (n) => {
  if (n.t !== 'sum') return null;
  const groups = new Map<string, { t: Term; c: Rat; rest: Node | null; i: number }[]>();
  n.terms.forEach((t, i) => {
    if (t.sign !== '+' && t.sign !== '-') return;
    const { c, rest } = coefOf(t.node);
    const k = rest ? key(rest) : '';
    const g = groups.get(k) ?? groups.set(k, []).get(k)!;
    g.push({ t, c: t.sign === '-' ? rat(-c.n, c.d) : c, rest, i });
  });
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const total = g.map((x) => x.c).reduce(rAdd);
    const dec = g.some((x) => hasDecimal(x.t.node));
    const at = g[0].i, others = new Set(g.slice(1).map((x) => x.i));
    const keep = n.terms.filter((_, i) => !others.has(i));
    const pos = keep.indexOf(n.terms[at]);
    if (total.n === 0n) {
      keep.splice(pos, 1);
      const zero = keep.length ? null : num(0);
      return {
        node: zero ?? { ...n, terms: keep },
        text: tr(`Взаимно уничтожаются: $${latex({ ...n, terms: g.map((x) => x.t) })} = 0$`, `These cancel out: $${latex({ ...n, terms: g.map((x) => x.t) })} = 0$`),
        links: zero ? into(g.map((x) => x.t.node), zero.id) : [],
      };
    }
    const node = withCoef(rat(total.n < 0n ? -total.n : total.n, total.d), g[0].rest, dec);
    keep[pos] = { sign: total.n < 0n ? '-' : '+', node };
    const links: Link[] = [];
    const coefId = coefToken(node, g[0].rest);
    for (const x of g) {
      if (x.rest && x !== g[0]) linkPairs(x.rest, g[0].rest!, links);
      if (coefId) numbersOf(x.t.node, x.rest).forEach((id) => links.push({ from: id, to: coefId }));
    }
    links.push({ from: `${g[0].t.node.id}.s`, to: `${node.id}.s` });
    return { node: { ...n, terms: keep }, text: g[0].rest ? tr('Складываем подобные слагаемые', 'Combine like terms') : tr('Считаем числа', 'Add up the numbers'), links };
  }
  return null;
};
/** id числового коэффициента внутри собранного слагаемого. */
function coefToken(n: Node, rest: Node | null): string | null {
  const keep = new Set(rest ? allIds(rest) : []);
  let found: string | null = null;
  some(n, (x) => x.t === 'num' && !keep.has(x.id) && ((found = x.id), true));
  return found;
}
function numbersOf(n: Node, rest: Node | null): string[] {
  const keep = new Set(rest ? allIds(rest) : []);
  return allIds(n).filter((id) => !keep.has(id));
}

const mulFrac: Rule = (n) => {
  if (n.t !== 'mul') return null;
  const i = n.factors.findIndex((f) => f.t === 'div');
  if (i < 0) return null;
  const d = n.factors[i] as Extract<Node, { t: 'div' }>;
  const fs = [...n.factors];
  if (isOne(d.num)) fs.splice(i, 1); else fs[i] = d.num;
  return { node: tidy({ ...d, num: mul(fs, n.id) }), text: tr('Вносим множитель в числитель', 'Move the factor into the numerator') };
};

const nestedDiv: Rule = (n) => {
  if (n.t !== 'div') return null;
  if (n.num.t === 'div') return { node: tidy({ ...n, num: n.num.num, den: mul([n.num.den, n.den]) }), text: tr('Дробь делим на выражение: знаменатели перемножаются', 'Dividing a fraction: the denominators multiply') };
  if (n.den.t === 'div') return { node: tidy({ ...n, num: mul([n.num, n.den.den]), den: n.den.num }), text: tr('Делить на дробь — умножить на перевёрнутую', 'To divide by a fraction, multiply by its reciprocal'), notes: nonZero(n.den.den) };
  return null;
};

/** a^k с натуральным k → [a, k] */
const split = (f: Node): [Node, number] => {
  const k = f.t === 'pow' ? asInt(f.exp) : null;
  return f.t === 'pow' && k ? [f.base, k] : [f, 1];
};
/** Убрать из n один множитель f (или понизить степень); null — если его там нет. */
function without(n: Node, f: Node): Node | null {
  if (same(n, f)) return num(1);
  if (n.t === 'sum') {
    const parts = n.terms.map((t) => without(t.node, f));
    return parts.every((p) => p) ? { ...n, terms: n.terms.map((t, i) => ({ sign: t.sign, node: parts[i]! })) } : null;
  }
  if (n.t === 'mul') {
    for (let i = 0; i < n.factors.length; i++) {
      const p = without(n.factors[i], f);
      if (p) { const fs = [...n.factors]; if (isOne(p)) fs.splice(i, 1); else fs[i] = p; return tidy({ ...n, factors: fs }); }
    }
  }
  if (n.t === 'pow') {
    const [b, k] = split(n);
    if (k > 1 && same(b, f)) return k === 2 ? b : { ...n, exp: num(k - 1, n.exp.id) };
  }
  return null;
}

const cancel: Rule = (n) => {
  if (n.t !== 'div') return null;
  // одинаковые множители
  for (const f of factorsOf(n.den)) {
    const [b] = split(f);
    if (isNumeric(b)) continue;
    const a = without(n.num, b), d = without(n.den, b);
    if (a && d) return { node: tidy(isOne(d) ? a : { ...n, num: a, den: d }), text: tr(`Сокращаем на ${$(b)}`, `Cancel ${$(b)}`), notes: nonZero(b) };
  }
  // числовые коэффициенты
  const dc = coefOf(n.den);
  if (dc.c.d !== 1n && !hasDecimal(n)) return null;
  const terms = termsOf(n.num).map((t) => ({ t, ...coefOf(t.node) }));
  if (hasDecimal(n)) {
    if (terms.length > 1 || !terms.length) return null;
    const q = rDiv(terms[0].c, dc.c);
    if (dc.c.n === dc.c.d) return null;
    const a = withCoef(q, terms[0].rest, true);
    const res = dc.rest ? { ...n, num: a, den: dc.rest } : a;
    if (key(res) === key(n)) return null;
    return { node: tidy(res), text: tr('Делим числа', 'Divide the numbers') };
  }
  if (terms.some((x) => x.c.d !== 1n)) return null;
  const g = terms.reduce((s, x) => gcd(s, x.c.n), dc.c.n);
  if (g <= 1n) return null;
  const links: Link[] = [];
  const shrink = (node: Node, c: Rat, rest: Node | null) => {
    const r = withCoef(rat(c.n / g), rest, false);
    const id = coefToken(r, rest);
    if (id) numbersOf(node, rest).forEach((x) => links.push({ from: x, to: id }));
    return r;
  };
  const top = terms.map((x) => { const r = shrink(x.t.node, x.c, x.rest); links.push({ from: `${x.t.node.id}.s`, to: `${r.id}.s` }); return { sign: x.t.sign, node: r }; });
  const a = n.num.t === 'sum' ? { ...n.num, terms: top } : top[0].node;
  const d = shrink(n.den, dc.c, dc.rest);
  return { node: tidy(isOne(d) ? a : { ...n, num: a, den: d }), text: tr(`Сокращаем дробь на ${g}`, `Reduce the fraction by ${g}`), links };
};

const samePow: Rule = (n) => {
  if (n.t !== 'mul') return null;
  for (let i = 0; i < n.factors.length; i++) {
    const [b, k] = split(n.factors[i]);
    if (isNumeric(b)) continue;
    for (let j = i + 1; j < n.factors.length; j++) {
      const [b2, k2] = split(n.factors[j]);
      if (!same(b, b2)) continue;
      const links: Link[] = []; linkPairs(b2, b, links);
      const e = num(k + k2);
      for (const f of [n.factors[i], n.factors[j]]) if (f.t === 'pow') links.push({ from: f.exp.id, to: e.id });
      const fs = n.factors.filter((_, x) => x !== j);
      fs[i] = pow(b, e, n.factors[i].t === 'pow' ? n.factors[i].id : undefined);
      return { node: tidy({ ...n, factors: fs }), text: tr(`Одинаковые множители собираем в степень: ${$(fs[i])}`, `Collect equal factors into a power: ${$(fs[i])}`), links };
    }
  }
  return null;
};

const powers: Rule = (n) => {
  if (n.t !== 'pow') return null;
  const { base: b, exp: e } = n;
  // (ⁿ√a)ⁿ
  if (b.t === 'root' && same(b.index, e))
    return { node: b.arg, text: tr('Степень и корень одной степени уничтожают друг друга', 'The power and the root undo each other'), notes: isInt(e) && !isEven(e) ? [] : nonNeg(b.arg) };
  if (b.t === 'abs' && isEven(e)) return { node: { ...n, base: b.arg }, text: tr('При чётной степени модуль не нужен', 'An even power makes the absolute value unnecessary') };
  if (isNeg(e) && asRat(e)) {
    const one = num(1), p = pow(b, e.terms[0].node, n.id);
    return { node: div(one, p), text: tr('Отрицательная степень — это дробь', 'A negative power is a fraction'), notes: nonZero(b) };
  }
  const k = asInt(e);
  if (k === null) return null;
  if (b.t === 'num' && k <= 64 && String(b.n).length * k <= 40) {
    const r = fromRat(powRat(asRat(b)!, k), hasDecimal(b));
    return { node: r, text: tr(`Считаем: $${latex(n)} = ${latex(r)}$`, `Calculate: $${latex(n)} = ${latex(r)}$`), links: into([n], r.id) };
  }
  if (b.t === 'pow' && isInt(b.exp)) {
    const m = num(asInt(b.exp)! * k, b.exp.id);
    return { node: { ...b, exp: m }, text: tr('Степень в степени: показатели перемножаются', 'Power of a power: multiply the exponents'), links: into([e], m.id) };
  }
  if (b.t === 'mul' || b.t === 'div') {
    const links: Link[] = [];
    let first = true;
    const ps = children(b).map((c) => { const x = first ? e : clone(e, links); first = false; return pow(c, x); });
    return { node: withChildren(b, ps), text: tr('Возводим в степень каждый множитель', 'Raise every factor to the power'), links };
  }
  return null;
};
function powRat(r: Rat, k: number): Rat { return rat(r.n ** BigInt(k), r.d ** BigInt(k)); }

/** Наибольшее c, для которого c^k делит n; возвращает [c, n / c^k]. */
export function extractRoot(n: bigint, k: number): [bigint, bigint] {
  let c = 1n;
  const K = BigInt(k);
  for (let p = 2n; p ** K <= n && p < 5000n; p++) while (n % p ** K === 0n) { n /= p ** K; c *= p; }
  if (n > 1n) { // большой точный корень
    const g = BigInt(Math.round(Number(n) ** (1 / k)));
    if (g > 1n && g ** K === n) return [c * g, 1n];
  }
  return [c, n];
}

const roots: Rule = (n) => {
  if (n.t !== 'root') return null;
  const a = n.arg, k = asInt(n.index);
  if (a.t === 'pow' && same(a.exp, n.index)) {
    if (k !== null && k % 2 === 0) return { node: abs(a.base, n.id), text: tr('Корень чётной степени из чётной степени — это модуль', 'An even root of an even power is the absolute value') };
    return { node: a.base, text: tr('Корень и степень уничтожают друг друга', 'The root and the power undo each other'), notes: k === null ? [tr(`Условие: $${latex(a.base)} > 0$ и $${latex(n.index)} \\ne 0$.`, `Condition: $${latex(a.base)} > 0$ and $${latex(n.index)} \\ne 0$.`)] : [] };
  }
  if (k === null || k < 2) return null;
  if (a.t === 'pow' && isInt(a.exp) && asInt(a.exp)! % k === 0) {
    const q = asInt(a.exp)! / k;
    const b = k % 2 === 0 && q % 2 === 1 ? abs(a.base) : a.base;
    return { node: tidy(pow(b, num(q, a.exp.id), a.id)), text: tr(`Делим показатель степени на ${k}`, `Divide the exponent by ${k}`) };
  }
  // ⁿ√(aⁿ·bⁿ), ⁿ√(aⁿ/bⁿ): каждый множитель извлекается нацело
  if ((a.t === 'mul' || a.t === 'div') && children(a).every((c) => c.t === 'pow' && isInt(c.exp) && asInt(c.exp)! % k === 0)) {
    const links: Link[] = [];
    const parts = children(a).map((c, i) => {
      if (!i) return { ...n, arg: c };
      const r = root(clone(n.index, links), c);
      links.push({ from: n.id, to: r.id });
      return r;
    });
    return { node: withChildren(a, parts), text: tr('Извлекаем корень из каждого множителя', 'Take the root of every factor'), links };
  }
  if (a.t === 'num') {
    const r = asRat(a)!;
    const [c, rest] = extractRoot(r.n, k), [cd, restD] = extractRoot(r.d, k);
    if (restD !== 1n || (c === 1n && r.d === 1n)) return null;
    const co = fromRat(rat(c, cd), hasDecimal(a));
    if (rest === 1n) return { node: co, text: tr(`Считаем корень: $${latex(n)} = ${latex(co)}$`, `Calculate the root: $${latex(n)} = ${latex(co)}$`), links: into([n], co.id) };
    if (r.d !== 1n) return null;
    const inner = num(rest, a.id);
    return { node: mul([co, { ...n, arg: inner }]), text: tr(`Выносим из-под корня ${$(co)}`, `Take ${$(co)} out of the root`), links: [{ from: a.id, to: co.id }] };
  }
  if (a.t === 'div' && isNumeric(a)) {
    const [, rd] = extractRoot(asRat(a.den)!.n, k);
    if (rd !== 1n) return null;
    const links: Link[] = [];
    const r2 = root(clone(n.index, links), a.den);
    links.push({ from: n.id, to: r2.id });
    return { node: { ...a, num: { ...n, arg: a.num }, den: r2 }, text: tr('Корень из дроби: отдельно из числителя и знаменателя', 'Root of a fraction: numerator and denominator separately'), links };
  }
  if (a.t === 'mul' && a.factors[0].t === 'num' && !a.factors[0].s) {
    const f = a.factors[0], [c, rest] = extractRoot(f.n, k);
    if (c === 1n) return null;
    const co = num(c);
    return { node: mul([co, { ...n, arg: tidy({ ...a, factors: rest === 1n ? a.factors.slice(1) : [num(rest, f.id), ...a.factors.slice(1)] }) }]), text: tr(`Выносим из-под корня ${$(co)}`, `Take ${$(co)} out of the root`), links: [{ from: f.id, to: co.id }] };
  }
  return null;
};

const absRule: Rule = (n) => {
  if (n.t !== 'abs') return null;
  if (isNumeric(n.arg) || n.arg.t === 'abs' || (n.arg.t === 'pow' && isEven(n.arg.exp)) || (n.arg.t === 'root' && isEven(n.arg.index)))
    return { node: n.arg, text: tr('Модуль неотрицательного выражения — оно само', 'The absolute value of a nonnegative expression is itself') };
  return null;
};

/** Табличные значения sin 0, cos 0, ln 1, ln e. */
const curveValues: Rule = (n) => {
  if (n.t !== 'fn') return null;
  const at = isZero(n.arg) ? { sin: 0, tan: 0, cos: 1, ln: null }[n.name]
    : n.name === 'ln' ? (isOne(n.arg) ? 0 : n.arg.t === 'const' && n.arg.name === 'e' ? 1 : null) : null;
  if (at === null) {
    // ln(eᵏ) = k, ln(1/eᵏ) = −k
    const a = n.arg, inv = n.name === 'ln' && a.t === 'div' && isOne(a.num), p = inv ? a.den : a;
    const isE = (x: Node) => x.t === 'const' && x.name === 'e';
    const k = n.name !== 'ln' ? null : isE(p) && inv ? num(1) : p.t === 'pow' && isE(p.base) ? p.exp : null;
    if (!k) return null;
    const r = inv ? sum([{ sign: '-', node: k }]) : k;
    return { node: r, text: `$${latex(n)} = ${latex(r)}$`, links: into([n], k.id) };
  }
  const r = num(at);
  return { node: r, text: `$${latex(n)} = ${at}$`, links: into([n], r.id) };
};

const RULES: Rule[] = [domain, signs, trivial, curveValues, openMinus, foldMul, likeTerms, mulFrac, nestedDiv, cancel, samePow, powers, roots, absRule];

/** Применить правило к первому подходящему узлу, начиная с самых глубоких. */
export function rewrite(n: Node, rule: Rule): Hit | null {
  const cs = children(n);
  for (let i = 0; i < cs.length; i++) {
    const h = rewrite(cs[i], rule);
    if (h) { const c = [...cs]; c[i] = h.node; return { ...h, node: withChildren(n, c) }; }
  }
  return rule(n);
}

/** Один элементарный шаг упрощения или null, если упрощать нечего. */
export function simplifyOnce(n: Node): Hit | null {
  rewrite(n, domain);
  for (const r of RULES) {
    const h = rewrite(n, r);
    if (h) return { ...h, node: tidy(h.node) };
  }
  return null;
}

// ---------- раскрытие скобок (по требованию, не автоматически) ----------
export function distribute(n: Node): Hit | null {
  if (n.t !== 'mul') return null;
  const i = n.factors.findIndex((f) => f.t === 'sum' && f.terms.length > 1);
  if (i < 0) return null;
  const s = n.factors[i] as Sum;
  const others = n.factors.filter((_, j) => j !== i);
  const links: Link[] = [];
  const terms: Term[] = [];
  // (a+b)(c+d): раскрываем сразу обе скобки
  const j = others.length === 1 && others[0].t === 'sum' && others[0].terms.length > 1 ? others[0] : null;
  let used = false;
  const copy = (x: Node, first: boolean) => (first ? x : clone(x, links));
  if (j) {
    s.terms.forEach((a, ai) => j.terms.forEach((b, bi) => {
      terms.push({ sign: mulSign(a.sign, b.sign) ?? '+', node: mul([copy(a.node, bi === 0), copy(b.node, ai === 0)]) });
    }));
    if (s.terms.some((t) => /[±∓]/.test(t.sign)) && j.terms.some((t) => /[±∓]/.test(t.sign))) return null;
  } else {
    for (const t of s.terms) {
      const o = others.map((x) => copy(x, !used));
      used = true;
      terms.push({ sign: t.sign, node: mul(i === 0 ? [t.node, ...o] : [...o, t.node]) });
    }
  }
  return { node: tidy(sum(terms, s.id)), text: tr('Раскрываем скобки: умножаем на каждое слагаемое', 'Expand: multiply every term'), links };
}

/** Раскрыть одну скобку, внутри которой есть v. */
export function expandOnce(n: Node, v: string): Hit | null {
  const h = rewrite(n, (x) => {
    if (!has(x, v)) return null;
    if (x.t === 'mul') return distribute(x);
    if (x.t === 'pow' && x.base.t === 'sum' && x.base.terms.length > 1) {
      const k = asInt(x.exp);
      if (!k || k < 2 || k > 4) return null;
      return k === 2 ? square(x) : cube(x, k);
    }
    return null;
  });
  return h && { ...h, node: tidy(h.node) };
}
function square(p: Pow): Hit {
  const links: Link[] = [], ts = (p.base as Sum).terms, out: Term[] = [];
  ts.forEach((a, i) => {
    out.push(plus(pow(a.node, i ? clone(p.exp, links) : p.exp)));
    ts.slice(i + 1).forEach((b) => {
      const two = num(2); links.push({ from: p.exp.id, to: two.id });
      out.push({ sign: mulSign(a.sign, b.sign) ?? '+', node: mul([two, clone(a.node, links), clone(b.node, links)]) });
    });
  });
  return { node: sum(out, p.base.id), text: ts.length === 2 ? tr('Квадрат двучлена: $(a+b)^2 = a^2+2ab+b^2$', 'Square of a binomial: $(a+b)^2 = a^2+2ab+b^2$') : tr('Возводим сумму в квадрат', 'Square the sum'), links };
}
function cube(p: Pow, k: number): Hit {
  const links: Link[] = [];
  const b2 = clone(p.base, links);
  const sq = square(pow(p.base, num(2, p.exp.id)));
  const rest = k === 3 ? b2 : pow(b2, num(k - 2));
  return { node: mul([sq.node, rest]), text: tr('Отделяем квадрат: $a^3 = a^2 \\cdot a$', 'Split off a square: $a^3 = a^2 \\cdot a$'), links: [...links, ...(sq.links ?? [])] };
}

// ---------- многочлен относительно v ----------
/** Степень v → список слагаемых-коэффициентов; null, если это не многочлен. */
export function polyTerms(n: Node, v: string): Map<number, Term[]> | null {
  const out = new Map<number, Term[]>();
  for (const t of termsOf(n)) {
    const d = degree(t.node, v);
    if (!d) return null;
    out.set(d.k, [...(out.get(d.k) ?? []), { sign: t.sign, node: d.c }]);
  }
  return out;
}
function degree(n: Node, v: string): { k: number; c: Node } | null {
  if (!has(n, v)) return { k: 0, c: n };
  if (n.t === 'sym') return { k: 1, c: num(1) };
  if (n.t === 'pow' && n.base.t === 'sym' && isInt(n.exp)) return { k: asInt(n.exp)!, c: num(1) };
  if (n.t === 'mul') {
    let k = 0; const cs: Node[] = [];
    for (const f of n.factors) {
      const d = degree(f, v);
      if (!d) return null;
      k += d.k;
      if (!isOne(d.c)) cs.push(d.c);
    }
    return { k, c: tidy(mul(cs)) };
  }
  if (n.t === 'div' && !has(n.den, v)) { const d = degree(n.num, v); return d && { k: d.k, c: div(d.c, n.den) }; }
  return null;
}
