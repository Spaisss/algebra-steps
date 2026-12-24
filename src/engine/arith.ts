import { tr } from '../i18n';
import { type Link, type Node, type Term, allIds, asInt, asRat, children, div, fromRat, hasDecimal, mul, neg, num, sum, symbols, tidy, withChildren } from './ast';
import { NoSolution } from './errors';
import { latex } from './print';
import { type Rat, gcd, rAdd, rDiv, rMul, rat } from './rational';
import type { Hit } from './rules';

/** Число, дальше считать нечего: 7, 0.5, 2/3, −4. */
function isValue(n: Node): boolean {
  if (n.t === 'num') return true;
  if (n.t === 'div')
    return n.num.t === 'num' && n.den.t === 'num' && !n.num.s && !n.den.s && n.den.n > 1n && gcd(n.num.n, n.den.n) === 1n;
  return n.t === 'sum' && n.terms.length === 1 && n.terms[0].sign === '-' && n.terms[0].node.t !== 'sum' && isValue(n.terms[0].node);
}
const into = (from: Node[], to: Node): Link[] => from.flatMap(allIds).map((id) => ({ from: id, to: to.id }));
const $ = (n: Node) => `$${latex(n)}$`;
const value = (r: Rat, dec: boolean) => fromRat(r, dec);
const done = (old: Node, parts: Node[], r: Node, text: string): Hit => ({ node: r, text: `${text}: ${$(old)} $= ${latex(r)}$`, links: into(parts, r) });

/**
 * Одно действие с числами в школьном порядке: сначала внутри скобок,
 * потом степени и корни, затем умножение и деление, в конце сложение и вычитание (слева направо).
 */
export function arithStep(n: Node): Hit | null {
  if (symbols(n).size || isValue(n)) return null;
  const cs = children(n);
  for (let i = 0; i < cs.length; i++) {
    const h = arithStep(cs[i]);
    if (h) { const c = [...cs]; c[i] = h.node; return { ...h, node: withChildren(n, c) }; }
  }
  const dec = hasDecimal(n);

  if (n.t === 'sum' && n.terms.length > 1) {
    const [a, b] = n.terms;
    const x = asRat(a.node), y = asRat(b.node);
    if (!x || !y || (a.sign !== '+' && a.sign !== '-') || (b.sign !== '+' && b.sign !== '-')) return null;
    const pair: Node = sum([a, b]);
    const rest = n.terms.slice(2);
    const put = (t: Term): Node => (rest.length ? { ...n, terms: [t, ...rest] } : tidy(sum([t])));
    if (!dec && x.d !== y.d) {
      const d = (x.d / gcd(x.d, y.d)) * y.d;
      const p = num((x.n < 0n ? -x.n : x.n) * (d / x.d)), q = num((y.n < 0n ? -y.n : y.n) * (d / y.d));
      const top = sum([{ sign: (a.sign === '-') !== x.n < 0n ? '-' : '+', node: p }, { sign: (b.sign === '-') !== y.n < 0n ? '-' : '+', node: q }]);
      const f = div(top, num(d));
      return { node: put({ sign: '+', node: f }), text: tr(`Приводим к общему знаменателю $${d}$`, `Use the common denominator $${d}$`), links: [...into([a.node], p), ...into([b.node], q)] };
    }
    const r = rAdd(a.sign === '-' ? rat(-x.n, x.d) : x, b.sign === '-' ? rat(-y.n, y.d) : y);
    const node = value(rat(r.n < 0n ? -r.n : r.n, r.d), dec);
    const h = done(pair, [a.node, b.node], node, b.sign === '-' ? tr('Вычитаем', 'Subtract') : tr('Складываем', 'Add'));
    if (r.n < 0n) h.text = `${b.sign === '-' ? tr('Вычитаем', 'Subtract') : tr('Складываем', 'Add')}: ${$(pair)} $= -${latex(node)}$`;
    return { ...h, node: put({ sign: r.n < 0n ? '-' : '+', node }) };
  }

  if (n.t === 'mul') {
    const [a, b] = n.factors;
    const x = asRat(a), y = asRat(b);
    if (!x || !y) return null;
    const rest = n.factors.slice(2);
    const put = (f: Node): Node => (rest.length ? { ...n, factors: [f, ...rest] } : f);
    const pair = mul([a, b]);
    if (!dec && (x.d > 1n || y.d > 1n) && x.n >= 0n && y.n >= 0n) {
      const top = mul([num(x.n), num(y.n)]), bot = mul([num(x.d), num(y.d)]);
      return { node: put(div(top, bot)), text: tr('Умножаем дроби: числитель на числитель, знаменатель на знаменатель', 'Multiply fractions: top by top, bottom by bottom'), links: [...into([a], top), ...into([b], bot)] };
    }
    const r = rMul(x, y);
    const h = done(pair, [a, b], value(r, dec), tr('Умножаем', 'Multiply'));
    return { ...h, node: put(h.node) };
  }

  if (n.t === 'div') {
    const x = asRat(n.num), y = asRat(n.den);
    if (!x || !y) return null;
    if (y.n === 0n) throw new NoSolution(tr('На ноль делить нельзя.', 'You cannot divide by zero.'));
    const simple = n.num.t === 'num' && n.den.t === 'num';
    if (!simple) {
      if (x.d === 1n && y.d === 1n) { // знак выносим перед дробью
        const f = div(value(rat(x.n < 0n ? -x.n : x.n), false), value(rat(y.n < 0n ? -y.n : y.n), false));
        const negative = (x.n < 0n) !== (y.n < 0n);
        return { node: negative ? neg(f) : f, text: tr('Определяем знак частного', 'Work out the sign of the quotient'), links: into([n], f) };
      }
      if (dec) return done(n, [n.num, n.den], value(rDiv(x, y), true), tr('Делим', 'Divide'));
      const flipped = value(rat(y.d, y.n), false);
      return { node: mul([n.num, flipped]), text: tr('Делить на дробь — это умножить на перевёрнутую', 'To divide by a fraction, multiply by its reciprocal'), links: into([n.den], flipped) };
    }
    const r = rDiv(x, y);
    if (dec || r.d === 1n) {
      const node = value(r, dec);
      return done(n, [n.num, n.den], node, tr('Делим', 'Divide'));
    }
    const g = gcd(x.n, y.n);
    if (g <= 1n) return null;
    const node = value(r, false);
    return { node, text: tr(`Сокращаем дробь на $${g}$`, `Reduce the fraction by $${g}$`), links: into([n.num, n.den], node) };
  }

  if (n.t === 'pow') {
    const b = asRat(n.base), k = asInt(n.exp);
    if (!b || k === null || k > 64 || String(b.n).length * k > 40) return null;
    if (b.n === 0n && k === 0) throw new NoSolution(tr('Выражение $0^0$ не определено.', 'The expression $0^0$ is undefined.'));
    return done(n, [n.base, n.exp], value(rat(b.n ** BigInt(k), b.d ** BigInt(k)), dec), tr('Возводим в степень', 'Raise to the power'));
  }
  return null;
}
