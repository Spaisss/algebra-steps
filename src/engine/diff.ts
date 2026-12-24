import {
  type Link, type Node, asInt, asRat, clone, der, div, fn, fromRat, has, isOne, minus, mul, neg, num, plus, pow, sum, tidy, children, withChildren,
} from './ast';
import { tr } from '../i18n';
import { MathError } from './errors';
import { latex } from './print';
import { rat } from './rational';
import type { Hit } from './rules';

/** Одно правило дифференцирования, начиная с внешней производной. null — производных больше нет. */
export function diffStep(n: Node, v: string): Hit | null {
  if (n.t === 'der') return rule(n.arg, v, n.id);
  const cs = children(n);
  for (let i = 0; i < cs.length; i++) {
    const h = diffStep(cs[i], v);
    if (h) { const c = [...cs]; c[i] = h.node; return { ...h, node: withChildren(n, c) }; }
  }
  return null;
}

/** (xⁿ)′ = n·xⁿ⁻¹: показатель спускается вперёд. */
function power(base: Node, exp: Node, links: Link[]): Node[] | null {
  const k = asRat(exp);
  if (!k) return null;
  const e = fromRat(rat(k.n - k.d, k.d));
  if (isOne(e)) return [exp, base];
  links.push({ from: exp.id, to: e.id });
  return [exp, pow(base, e)];
}

function rule(u: Node, v: string, id: string): Hit {
  const links: Link[] = [];
  const $ = (n: Node) => `$${latex(n)}$`;
  const hit = (node: Node, text: string): Hit => ({ node: tidy(node), text, links });
  const cp = (n: Node) => clone(n, links);

  if (!has(u, v)) {
    const z = num(0); links.push({ from: u.id, to: z.id });
    return hit(z, tr(`${$(u)} — число, его производная равна 0`, `${$(u)} is a constant, so its derivative is 0`));
  }
  switch (u.t) {
    case 'sym': {
      const one = num(1); links.push({ from: u.id, to: one.id });
      return hit(one, tr(`Производная ${$(u)} равна 1`, `The derivative of ${$(u)} is 1`));
    }
    case 'sum':
      return hit({ ...u, terms: u.terms.map((t) => ({ sign: t.sign, node: der(t.node) })) }, tr('Производная суммы: берём производную каждого слагаемого отдельно', 'Sum rule: differentiate every term separately'));
    case 'mul': {
      const c = u.factors.filter((f) => !has(f, v)), x = u.factors.filter((f) => has(f, v));
      if (c.length) {
        const g = x.length === 1 ? x[0] : null;
        if (g?.t === 'sym') return hit(mul(c), tr(`Производная $kx$ равна $k$: переменная исчезает`, `The derivative of $kx$ is $k$: the variable disappears`));
        if (g?.t === 'pow' && g.base.t === 'sym') {
          const p = power(g.base, g.exp, links);
          if (p) return hit(mul([...c, ...p]), tr(`Степенное правило $(x^n)' = n x^{n-1}$: показатель спускается вперёд, степень уменьшается на 1`, `Power rule $(x^n)' = n x^{n-1}$: the exponent comes down in front, the power drops by 1`));
        }
        return hit(mul([...c, der(tidy({ ...u, factors: x }))]), tr('Постоянный множитель выносим за знак производной', 'Constant factor rule: pull the constant out'));
      }
      const a = x[0], b = tidy({ ...u, factors: x.slice(1) });
      return hit(sum([plus(mul([der(a, id), b])), plus(mul([cp(a), der(cp(b))]))]), tr("Производная произведения: $(u v)' = u' v + u v'$", "Product rule: $(u v)' = u' v + u v'$"));
    }
    case 'div': {
      if (!has(u.den, v)) return hit({ ...u, num: der(u.num, id) }, tr('Знаменатель — число, выносим его за знак производной', 'The denominator is a constant: pull it out'));
      const w = u.den, sq = w.t === 'pow' && asInt(w.exp) ? pow(w.base, num(asInt(w.exp)! * 2)) : pow(w, num(2));
      if (!has(u.num, v)) return hit(neg({ ...u, num: mul([u.num, der(cp(w))]), den: sq }), tr("Производная дроби с числом сверху: $\\left(\\frac{c}{v}\\right)' = -\\frac{c v'}{v^2}$", "Reciprocal rule: $\\left(\\frac{c}{v}\\right)' = -\\frac{c v'}{v^2}$"));
      return hit({ ...u, num: sum([plus(mul([der(u.num, id), cp(w)])), minus(mul([cp(u.num), der(cp(w))]))]), den: sq },
        tr("Производная дроби: $\\left(\\frac{u}{v}\\right)' = \\frac{u' v - u v'}{v^2}$", "Quotient rule: $\\left(\\frac{u}{v}\\right)' = \\frac{u' v - u v'}{v^2}$"));
    }
    case 'pow': {
      const { base: b, exp: e } = u;
      if (!has(e, v)) {
        const p = power(b, e, links) ?? [e, pow(b, sum([plus(cp(e)), minus(num(1))]))];
        if (b.t === 'sym') return hit(mul(p), tr(`Степенное правило $(x^n)' = n x^{n-1}$: показатель спускается вперёд, степень уменьшается на 1`, `Power rule $(x^n)' = n x^{n-1}$: the exponent comes down in front, the power drops by 1`));
        return hit(mul([...p, der(cp(b), id)]), tr(`Цепное правило: производная внешней степени умножается на производную внутренней части ${$(b)}`, `Chain rule: differentiate the outer power, then multiply by the derivative of the inside ${$(b)}`));
      }
      if (has(b, v)) throw new MathError(tr('Переменная стоит и в основании, и в показателе степени. Такую производную я пока не беру.', 'The variable is in both the base and the exponent. I cannot differentiate that yet.'));
      const isE = b.t === 'const' && b.name === 'e';
      const parts: Node[] = [u];
      if (!isE) parts.push(fn('ln', cp(b)));
      if (e.t !== 'sym') parts.push(der(cp(e), id));
      return hit(parts.length > 1 ? mul(parts) : u, isE
        ? e.t === 'sym' ? tr('$e^x$ — особая функция: её производная равна ей самой', '$e^x$ is special: it is its own derivative')
          : tr("Цепное правило: $(e^u)' = e^u \\cdot u'$", "Chain rule: $(e^u)' = e^u \\cdot u'$")
        : tr("Производная показательной функции: $(a^u)' = a^u \\ln a \\cdot u'$", "Exponential rule: $(a^u)' = a^u \\ln a \\cdot u'$"));
    }
    case 'root': {
      const k = asInt(u.index);
      if (k === null) throw new MathError(tr('Не могу взять производную корня с такой степенью.', 'I cannot differentiate a root with this index.'));
      const top = u.arg.t === 'sym' ? num(1) : der(cp(u.arg), id);
      return hit(div(top, mul([num(k), k === 2 ? u : pow(u, num(k - 1))])), k === 2
        ? tr("Производная корня: $(\\sqrt{u})' = \\frac{u'}{2\\sqrt{u}}$", "Square root rule: $(\\sqrt{u})' = \\frac{u'}{2\\sqrt{u}}$")
        : tr("Производная корня: $(\\sqrt[n]{u})' = \\frac{u'}{n(\\sqrt[n]{u})^{n-1}}$", "Root rule: $(\\sqrt[n]{u})' = \\frac{u'}{n(\\sqrt[n]{u})^{n-1}}$"));
    }
    case 'fn': {
      const a = u.arg, inner = (x: Node): Node => (a.t === 'sym' ? x : mul([x, der(cp(a), id)]));
      const topped = (den: Node) => div(a.t === 'sym' ? num(1) : der(cp(a), id), den);
      if (u.name === 'sin') return hit(inner(fn('cos', a, u.id)), tr("$(\\sin u)' = \\cos u \\cdot u'$", "$(\\sin u)' = \\cos u \\cdot u'$"));
      if (u.name === 'cos') return hit(neg(inner(fn('sin', a, u.id))), tr("$(\\cos u)' = -\\sin u \\cdot u'$", "$(\\cos u)' = -\\sin u \\cdot u'$"));
      if (u.name === 'tan') return hit(topped(pow(fn('cos', a, u.id), num(2))), "$(\\tan u)' = \\frac{u'}{\\cos^2 u}$");
      return hit(topped(a), "$(\\ln u)' = \\frac{u'}{u}$");
    }
    case 'abs': return hit(mul([div(u, cp(u.arg)), der(cp(u.arg), id)]), tr("Производная модуля: $|u|' = \\frac{|u|}{u} \\cdot u'$", "Absolute value rule: $|u|' = \\frac{|u|}{u} \\cdot u'$"));
    default: throw new MathError(tr('Не могу взять такую производную.', 'I cannot differentiate this.'));
  }
}
