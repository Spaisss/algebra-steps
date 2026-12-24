import { type Rat, rat } from './rational';

/** Знак слагаемого. «∓» появляется, когда «±» переносят через знак равенства. */
export type Sign = '+' | '-' | '±' | '∓';

/**
 * Дерево выражений. Узлы неизменяемы; `id` сохраняется, пока символ «живёт» в формуле, —
 * по нему анимация понимает, что и куда переехало.
 */
export interface Num { t: 'num'; id: string; /** значение = n / 10^s, всегда ≥ 0 */ n: bigint; s: number }
export interface Sym { t: 'sym'; id: string; name: string }
export interface Term { sign: Sign; node: Node }
/** Сумма. Унарный минус — сумма из одного слагаемого со знаком «-». */
export interface Sum { t: 'sum'; id: string; terms: Term[] }
export interface Mul { t: 'mul'; id: string; factors: Node[] }
export interface Div { t: 'div'; id: string; num: Node; den: Node }
export interface Pow { t: 'pow'; id: string; base: Node; exp: Node }
export interface Root { t: 'root'; id: string; index: Node; arg: Node }
export interface Abs { t: 'abs'; id: string; arg: Node }
/** Число e или π. */
export interface Const { t: 'const'; id: string; name: 'e' | 'pi' }
export type FnName = 'sin' | 'cos' | 'tan' | 'ln';
export interface Fn { t: 'fn'; id: string; name: FnName; arg: Node }
/** Ещё не вычисленная производная (…)′ */
export interface Der { t: 'der'; id: string; arg: Node }
export type Node = Num | Sym | Sum | Mul | Div | Pow | Root | Abs | Const | Fn | Der;

/** bare — это пример без знака «=»: правой части нет (right не показывается). */
export interface Eq { id: string; left: Node; right: Node; bare?: boolean }

/** `from` (старый id) → `to` (новый id): откуда вылетает копия или во что вливается символ. */
export interface Link { from: string; to: string }

let counter = 0;
export const fresh = () => `n${++counter}`;

export const num = (v: number | bigint, id = fresh()): Num => ({ t: 'num', id, n: BigInt(v), s: 0 });
export const sym = (name: string, id = fresh()): Sym => ({ t: 'sym', id, name });
export const sum = (terms: Term[], id = fresh()): Sum => ({ t: 'sum', id, terms });
export const mul = (factors: Node[], id = fresh()): Mul => ({ t: 'mul', id, factors });
export const div = (a: Node, b: Node, id = fresh()): Div => ({ t: 'div', id, num: a, den: b });
export const pow = (base: Node, exp: Node, id = fresh()): Pow => ({ t: 'pow', id, base, exp });
export const root = (index: Node, arg: Node, id = fresh()): Root => ({ t: 'root', id, index, arg });
export const abs = (arg: Node, id = fresh()): Abs => ({ t: 'abs', id, arg });
export const constant = (name: Const['name'], id = fresh()): Const => ({ t: 'const', id, name });
export const fn = (name: FnName, arg: Node, id = fresh()): Fn => ({ t: 'fn', id, name, arg });
export const der = (arg: Node, id = fresh()): Der => ({ t: 'der', id, arg });
export const neg = (node: Node): Sum => sum([{ sign: '-', node }]);
export const plus = (node: Node): Term => ({ sign: '+', node });
export const minus = (node: Node): Term => ({ sign: '-', node });

const FLIP: Record<Sign, Sign> = { '+': '-', '-': '+', '±': '∓', '∓': '±' };
export const flip = (s: Sign): Sign => FLIP[s];
/** Произведение знаков; null, если перемножаются два «±» — это не свести к одному знаку. */
export function mulSign(a: Sign, b: Sign): Sign | null {
  if (a === '+') return b;
  if (b === '+') return a;
  if (a === '-') return flip(b);
  if (b === '-') return flip(a);
  return null;
}

export function children(n: Node): Node[] {
  switch (n.t) {
    case 'num': case 'sym': case 'const': return [];
    case 'sum': return n.terms.map((t) => t.node);
    case 'mul': return n.factors;
    case 'div': return [n.num, n.den];
    case 'pow': return [n.base, n.exp];
    case 'root': return [n.index, n.arg];
    case 'abs': case 'fn': case 'der': return [n.arg];
  }
}

export function withChildren(n: Node, c: Node[]): Node {
  switch (n.t) {
    case 'num': case 'sym': case 'const': return n;
    case 'sum': return { ...n, terms: n.terms.map((t, i) => ({ sign: t.sign, node: c[i] })) };
    case 'mul': return { ...n, factors: c };
    case 'div': return { ...n, num: c[0], den: c[1] };
    case 'pow': return { ...n, base: c[0], exp: c[1] };
    case 'root': return { ...n, index: c[0], arg: c[1] };
    case 'abs': case 'fn': case 'der': return { ...n, arg: c[0] };
  }
}

/** Копия с новыми id; в links записывается, от какого символа она произошла. */
export function clone(n: Node, links?: Link[]): Node {
  const id = fresh();
  links?.push({ from: n.id, to: id });
  return { ...withChildren(n, children(n).map((c) => clone(c, links))), id } as Node;
}

/** Все id в поддереве a вливаются в узел b. */
export const allIds = (n: Node): string[] => [n.id, ...children(n).flatMap(allIds)];

/** Попарно связать одинаковые по структуре деревья (одно вливается в другое). */
export function linkPairs(from: Node, to: Node, links: Link[]) {
  links.push({ from: from.id, to: to.id });
  const a = children(from), b = children(to);
  a.forEach((x, i) => b[i] && linkPairs(x, b[i], links));
}

/** Каноническая строка: структурное равенство с точностью до порядка слагаемых и множителей. */
export function key(n: Node): string {
  switch (n.t) {
    case 'num': { const r = rat(n.n, 10n ** BigInt(n.s)); return `${r.n}/${r.d}`; }
    case 'sym': return n.name;
    case 'sum': return `(${n.terms.map((t) => t.sign + key(t.node)).sort().join('')})`;
    case 'mul': return `[${n.factors.map(key).sort().join('*')}]`;
    case 'div': return `{${key(n.num)}:${key(n.den)}}`;
    case 'pow': return `<${key(n.base)}^${key(n.exp)}>`;
    case 'root': return `r<${key(n.index)},${key(n.arg)}>`;
    case 'abs': return `|${key(n.arg)}|`;
    case 'const': return `#${n.name}`;
    case 'fn': return `${n.name}<${key(n.arg)}>`;
    case 'der': return `D<${key(n.arg)}>`;
  }
}
export const same = (a: Node, b: Node) => key(a) === key(b);

export const count = (n: Node, v: string): number =>
  n.t === 'sym' ? Number(n.name === v) : children(n).reduce((s, c) => s + count(c, v), 0);
export const has = (n: Node, v: string) => count(n, v) > 0;
export function symbols(n: Node, out = new Set<string>()): Set<string> {
  if (n.t === 'sym') out.add(n.name);
  children(n).forEach((c) => symbols(c, out));
  return out;
}
export const some = (n: Node, f: (n: Node) => boolean): boolean => f(n) || children(n).some((c) => some(c, f));

export const isZero = (n: Node) => n.t === 'num' && n.n === 0n;
export const isOne = (n: Node) => n.t === 'num' && n.s === 0 && n.n === 1n;
/** Натуральное (или 0) число как JS number, иначе null. */
export const asInt = (n: Node): number | null =>
  n.t === 'num' && n.s === 0 && n.n < 1000000n ? Number(n.n) : null;

/** Точное рациональное значение для чисел, дробей из чисел и их отрицаний. */
export function asRat(n: Node): Rat | null {
  if (n.t === 'num') return rat(n.n, 10n ** BigInt(n.s));
  if (n.t === 'div') {
    const a = asRat(n.num), b = asRat(n.den);
    return a && b && b.n !== 0n ? rat(a.n * b.d, a.d * b.n) : null;
  }
  if (n.t === 'sum' && n.terms.length === 1 && n.terms[0].sign === '-') {
    const a = asRat(n.terms[0].node);
    return a && rat(-a.n, a.d);
  }
  return null;
}

/** Рациональное число ≥ 0 → узел; decimal=true сохраняет десятичную запись, если она конечна. */
export function fromRat(r: Rat, decimal = false): Node {
  if (r.n < 0n) return neg(fromRat(rat(-r.n, r.d), decimal));
  if (r.d === 1n) return num(r.n);
  if (decimal) {
    let p = 1n;
    for (let s = 0; s <= 12; s++, p *= 10n)
      if (p % r.d === 0n) return { t: 'num', id: fresh(), n: (r.n * p) / r.d, s };
  }
  return div(num(r.n), num(r.d));
}
export const hasDecimal = (n: Node) => some(n, (x) => x.t === 'num' && x.s > 0);

export const termsOf = (n: Node): Term[] => (n.t === 'sum' ? n.terms : [plus(n)]);
export const factorsOf = (n: Node): Node[] => (n.t === 'mul' ? n.factors : [n]);
export const isNeg = (n: Node): n is Sum => n.t === 'sum' && n.terms.length === 1;

/** Бесшумная нормализация структуры: вложенные суммы/произведения, одиночные узлы. */
export function tidy(n: Node): Node {
  const m = withChildren(n, children(n).map(tidy));
  if (m.t === 'sum') {
    const out: Term[] = [];
    for (const t of m.terms) {
      if (t.node.t === 'sum') {
        if (t.sign === '+') { out.push(...t.node.terms); continue; }
        if (t.node.terms.length === 1) {
          const s = mulSign(t.sign, t.node.terms[0].sign);
          if (s) { out.push({ sign: s, node: t.node.terms[0].node }); continue; }
        }
      }
      out.push(t);
    }
    if (!out.length) return num(0);
    if (out.length === 1 && out[0].sign === '+') return out[0].node;
    return { ...m, terms: out };
  }
  if (m.t === 'mul') {
    const out = m.factors.flatMap((f) => (f.t === 'mul' ? f.factors : [f]));
    if (!out.length) return num(1);
    return out.length === 1 ? out[0] : { ...m, factors: out };
  }
  return m;
}

/**
 * Численное значение. pm: какой знак берётся у «±».
 * Вне области определения — NaN.
 */
export function evalNum(n: Node, env: Record<string, number>, pm: 1 | -1 = 1): number {
  const e = (x: Node) => evalNum(x, env, pm);
  switch (n.t) {
    case 'num': return Number(n.n) / 10 ** n.s;
    case 'sym': return env[n.name] ?? NaN;
    case 'sum': return n.terms.reduce((s, t) => s + { '+': 1, '-': -1, '±': pm, '∓': -pm }[t.sign] * e(t.node), 0);
    case 'mul': return n.factors.reduce((s, f) => s * e(f), 1);
    case 'div': { const d = e(n.den); return Math.abs(d) < 1e-12 ? NaN : e(n.num) / d; }
    case 'abs': return Math.abs(e(n.arg));
    case 'const': return n.name === 'e' ? Math.E : Math.PI;
    case 'fn': { const a = e(n.arg); return n.name === 'ln' ? (a > 0 ? Math.log(a) : NaN) : Math[n.name](a); }
    case 'der': return NaN;
    case 'root': return realRoot(e(n.arg), e(n.index));
    case 'pow': {
      const b = e(n.base), r = asRat(n.exp);
      if (b === 0 && e(n.exp) <= 0) return NaN;
      if (b < 0 && r && r.d % 2n === 1n)
        return (r.n % 2n === 0n ? 1 : -1) * Math.pow(-b, e(n.exp));
      return Math.pow(b, e(n.exp));
    }
  }
}
export function realRoot(a: number, k: number): number {
  if (k === 0) return NaN;
  if (a < 0 && Number.isInteger(k) && k % 2 !== 0) return -Math.pow(-a, 1 / k);
  // крошечный минус от округления не должен превращать 0 в «нет корней»
  return Math.pow(a < 0 && a > -1e-12 ? 0 : a, 1 / k);
}
