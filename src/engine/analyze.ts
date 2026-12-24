import { type Eq, type Node, asRat, children, clone, evalNum, fresh, has, num, der, some, sym, symbols, tidy, withChildren } from './ast';
import { tr } from '../i18n';
import { arithStep } from './arith';
import { diffStep } from './diff';
import { MathError, NoSolution } from './errors';
import { latex } from './print';
import { expandOnce, polyTerms, rewrite, simplifyOnce } from './rules';
import type { RunResult } from './run';
import { Engine, pickSign } from './solve';

export type PointKind = 'zero' | 'max' | 'min' | 'saddle' | 'inflection';
export interface Point { kind: PointKind; x: number; y: number; /** координаты в LaTeX, точные или с ≈ */ xl: string; yl: string; exact: boolean; why: string }
export interface Topic { run: RunResult; points: Point[]; summary: string }
export interface Analysis { v: string; f: Node; d1?: Node; d2?: Node; diff: RunResult; zeros: Topic; extrema?: Topic; inflection?: Topic }

/** Границы, в которых численно ищем точки. */
export const RANGE = 20;
const size = (n: Node): number => 1 + children(n).reduce((s, c) => s + size(c), 0);
export const at = (n: Node, v: string) => (x: number) => evalNum(n, { [v]: x });

export function fmt(x: number): string {
  const r = Math.abs(x) < 5e-10 ? 0 : x;
  const s = Math.abs(r) >= 1e6 || (r !== 0 && Math.abs(r) < 1e-3) ? r.toExponential(2) : String(Number(r.toFixed(3)));
  return s.replace(/e\+?(-?\d+)/, ' \\cdot 10^{$1}');
}

/** Один шаг счёта: числа по школьному порядку, затем правила. */
const calc = (n: Node) => rewrite(n, (x) => (symbols(x).size || some(x, (y) => y.t === 'der') ? null : arithStep(x))) ?? simplifyOnce(n);
function quiet(n: Node): Node {
  for (let i = 0; i < 80; i++) { const h = calc(n); if (!h) break; n = tidy(h.node); }
  return n;
}
function put(en: Engine, id: string, right: Node, text: string, o = {}) {
  en.put(id, [{ ...en.get(id), right: tidy(right) }], text, o);
}
function finish(en: Engine, id: string) {
  for (let i = 0; i < 90; i++) {
    const h = calc(en.get(id).right);
    if (!h) return;
    put(en, id, h.node, h.text, h);
  }
}

const D = (n: number, v: string) => `f${"'".repeat(n)}(${v})`;

function derivatives(f0: Node, v: string): { run: RunResult; f: Node; d1?: Node; d2?: Node } {
  const id = fresh();
  const en = new Engine([{ id, left: sym(D(0, v)), right: f0 }]);
  en.steps[0] = { ...en.steps[0], text: tr('Исходная функция', 'The original function') };
  const out: { run: RunResult; f: Node; d1?: Node; d2?: Node } = { run: { steps: en.steps, actions: [] }, f: f0 };
  try {
    // многочлен в скобках сначала раскрываем: так производная проще
    const saved = [...en.steps], eqs = en.eqs;
    let poly = !!polyTerms(f0, v);
    if (!poly && !some(f0, (n) => n.t === 'fn' || n.t === 'root' || n.t === 'abs' || (n.t === 'div' && has(n.den, v)))) {
      for (let i = 0; i < 12; i++) {
        const h = expandOnce(en.get(id).right, v);
        if (!h) break;
        put(en, id, h.node, h.text, h); finish(en, id);
      }
      poly = !!polyTerms(en.get(id).right, v);
      if (!poly) { en.steps.splice(0, en.steps.length, ...saved); en.eqs = eqs; }
    }
    if (poly) finish(en, id);
    for (const n of [1, 2] as const) {
      const prev = en.get(id).right;
      if (size(prev) > 150) throw new MathError(tr('Вторая производная получается слишком громоздкой.', 'The second derivative becomes too bulky.'));
      en.action = n - 1;
      en.put(id, [{ id, left: sym(D(n, v), en.get(id).left.id), right: der(prev) }], n === 1
        ? tr("Ищем первую производную: она показывает наклон графика", 'Find the first derivative: it gives the slope of the graph')
        : tr('Ищем вторую производную: это производная от первой', 'Find the second derivative: the derivative of the first one'));
      for (let i = 0; i < 40; i++) {
        const h = diffStep(en.get(id).right, v);
        if (!h) break;
        put(en, id, h.node, h.text, h);
      }
      finish(en, id);
      out[n === 1 ? 'd1' : 'd2'] = en.get(id).right;
    }
  } catch (e) {
    if (!(e instanceof MathError)) throw e;
    out.run.error = { message: e.message, action: 0 };
  }
  out.run.steps = en.steps;
  return out;
}

/** Нули g на [−RANGE, RANGE]: смена знака и касания оси. Полюсы отбрасываются. */
export function numericRoots(g: (x: number) => number): number[] {
  const N = 6000, h = (2 * RANGE) / N, xs: number[] = [];
  const add = (x: number) => {
    const s = Math.round(x * 12) / 12;
    if (Math.abs(s - x) < 1e-6 && Math.abs(g(s)) < 1e-9) x = s;
    if (!xs.some((y) => Math.abs(x - y) < 1e-5)) xs.push(x);
  };
  // сетка чуть сдвинута, чтобы целые корни не попадали ровно в узел
  let a = -RANGE - h * 0.37, ga = g(a), gp = NaN;
  for (let i = 0; i <= N + 1; i++) {
    const b = a + h, gb = g(b);
    if (ga === 0) add(a);
    else if (ga * gb < 0) {
      let l = a, r = b, gl = ga;
      for (let k = 0; k < 70; k++) { const m = (l + r) / 2, gm = g(m); if (gl * gm <= 0) r = m; else { l = m; gl = gm; } }
      const m = (l + r) / 2;
      if (Math.abs(g(m)) <= Math.min(Math.abs(ga), Math.abs(gb)) + 1e-9) add(m);
    } else if (Math.abs(ga) < Math.abs(gp) && Math.abs(ga) <= Math.abs(gb)) {
      let l = a - h, r = b;
      for (let k = 0; k < 90; k++) { const p = l + (r - l) / 3, q = r - (r - l) / 3; if (Math.abs(g(p)) < Math.abs(g(q))) r = q; else l = p; }
      const m = (l + r) / 2;
      if (Math.abs(g(m)) < 1e-11) add(m);
    }
    gp = ga; a = b; ga = gb;
  }
  return xs.filter((x) => Math.abs(x) <= RANGE + 1e-9).sort((p, q) => p - q);
}

interface Found { run: RunResult; xs: { x: number; node: Node | null }[]; everywhere: boolean }
function findZeros(n: Node, v: string, order: number): Found {
  const id = fresh();
  const name = D(order, v);
  const start: Eq = { id, left: clone(n), right: num(0) };
  const en = new Engine([start]);
  en.action = 0;
  en.steps[0] = { ...en.steps[0], text: tr(`Приравниваем к нулю: $${name} = 0$`, `Set equal to zero: $${name} = 0$`) };
  const run: RunResult = { steps: en.steps, actions: [] };
  const fail = (message: string) => { run.error = { message, action: 0 }; };
  if (!has(n, v)) {
    const zero = Math.abs(evalNum(n, {})) < 1e-12;
    fail(zero ? tr(`$${name}$ равна нулю везде.`, `$${name}$ is zero everywhere.`) : tr(`$${name} = ${latex(n)}$ — это число, оно никогда не равно нулю.`, `$${name} = ${latex(n)}$ is a constant and never equals zero.`));
    return { run, xs: [], everywhere: zero };
  }
  const g = at(n, v);
  const nums = numericRoots(g);
  const exact: { x: number; node: Node }[] = [];
  let solved = false;
  try {
    en.solve(id, v);
    solved = true;
    for (const e of en.eqs) for (const pm of [1, -1] as const) {
      const node = quiet(tidy(pickSign(clone(e.right), pm))), x = evalNum(node, {});
      if (Number.isFinite(x) && Math.abs(g(x)) < 1e-6 && !exact.some((y) => Math.abs(y.x - x) < 1e-7)) exact.push({ x, node });
    }
  } catch (e) {
    if (e instanceof NoSolution) solved = true;
    else if (!(e instanceof MathError || e instanceof RangeError)) throw e;
    if (!(e instanceof NoSolution) || !nums.length) fail((e as Error).message);
  }
  run.steps = en.steps;
  const near = (x: number) => exact.some((e) => Math.abs(e.x - x) < 1e-4);
  if (solved && nums.every(near)) return { run, xs: exact.sort((a, b) => a.x - b.x), everywhere: false };
  // формулой не вышло (или вышло не всё) — берём численные значения
  const text = nums.length
    ? tr(`Точной формулы эти правила не дают, поэтому точки найдены численно на отрезке $[-${RANGE};\\,${RANGE}]$.`, `These rules give no exact formula, so the points were found numerically on $[-${RANGE},\\,${RANGE}]$.`)
    : tr(`На отрезке $[-${RANGE};\\,${RANGE}]$ таких точек нет.`, `There are no such points on $[-${RANGE},\\,${RANGE}]$.`);
  fail(`${run.error?.message ?? ''} ${text}`.trim());
  return { run, xs: nums.slice(0, 40).map((x) => ({ x, node: null })), everywhere: false };
}

function substitute(n: Node, v: string, x: Node): Node {
  if (n.t === 'sym') return n.name === v ? clone(x) : n;
  return tidy(withChildren(n, children(n).map((c) => substitute(c, v, x))));
}
/** Значение n в точке: точное, если выходит рациональным, иначе приближённое. */
function valueAt(n: Node, v: string, p: { x: number; node: Node | null }): string {
  const approx = evalNum(n, { [v]: p.x });
  if (p.node) {
    try { const r = quiet(substitute(clone(n), v, p.node)); if (asRat(r) || size(r) <= 6) return latex(r); } catch { /* ниже — приближённо */ }
  }
  return fmt(approx);
}

function point(kind: PointKind, f: Node, v: string, p: { x: number; node: Node | null }, why: string): Point {
  const exact = !!p.node && size(p.node) <= 14;
  return { kind, x: p.x, y: at(f, v)(p.x), xl: exact ? latex(p.node!) : fmt(p.x), yl: valueAt(f, v, p), exact, why };
}

export function analyze(f0: Node, variable?: string): Analysis {
  const v = variable ?? [...symbols(f0)][0] ?? 'x';
  const ds = derivatives(f0, v);
  const { d1, d2 } = ds;
  const f = at(f0, v), g1 = d1 && at(d1, v), g2 = d2 && at(d2, v);
  /** Знаки g слева и справа от точки, не задевая соседние нули. */
  const sides = (g: (x: number) => number, x: number, all: { x: number }[]) => {
    const gap = Math.min(0.02, ...all.filter((o) => o.x !== x).map((o) => Math.abs(o.x - x) / 3));
    return [Math.sign(g(x - gap)), Math.sign(g(x + gap))];
  };

  const z = findZeros(f0, v, 0);
  const zeros: Topic = {
    run: z.run, points: z.xs.map((p) => point('zero', f0, v, p, tr(`$f(${latexX(p)}) = 0$: график пересекает или касается оси $${v}$`, `$f(${latexX(p)}) = 0$: the graph meets the $${v}$ axis`))),
    summary: z.xs.length ? '' : z.everywhere ? tr('Функция равна нулю везде.', 'The function is zero everywhere.') : tr('Нулей нет: график не пересекает ось.', 'No zeros: the graph never meets the axis.'),
  };

  let extrema: Topic | undefined, inflection: Topic | undefined;
  if (d1 && g1) {
    const e = findZeros(d1, v, 1), pts: Point[] = [];
    for (const p of e.xs) {
      if (!Number.isFinite(f(p.x))) continue;
      const [l, r] = sides(g1, p.x, e.xs), s = g2 ? g2(p.x) : NaN;
      if (!l || !r || Number.isNaN(l) || Number.isNaN(r)) continue;
      const kind = l < 0 && r > 0 ? 'min' : l > 0 && r < 0 ? 'max' : 'saddle';
      const X = latexX(p);
      const second = d2 && Math.abs(s) > 1e-7 ? `$f''(${X}) ${p.node ? '=' : '\\approx'} ${valueAt(d2, v, p)} ${s > 0 ? '> 0' : '< 0'}$` : null;
      pts.push(point(kind, f0, v, p,
        kind === 'saddle' ? tr("$f'$ не меняет знак: график лишь на миг становится горизонтальным", "$f'$ keeps its sign: the graph only levels off for a moment")
        : second ? (kind === 'min' ? tr(`${second}, значит, это минимум`, `${second}, so it is a minimum`) : tr(`${second}, значит, это максимум`, `${second}, so it is a maximum`))
        : kind === 'min' ? tr("$f'$ меняет знак с минуса на плюс: минимум", "$f'$ changes from minus to plus: a minimum") : tr("$f'$ меняет знак с плюса на минус: максимум", "$f'$ changes from plus to minus: a maximum")));
    }
    extrema = { run: e.run, points: pts, summary: pts.some((p) => p.kind !== 'saddle') ? '' : tr('Экстремумов нет.', 'There are no extrema.') };
  }
  if (d2 && g2) {
    const e = findZeros(d2, v, 2), pts: Point[] = [];
    for (const p of e.xs) {
      if (!Number.isFinite(f(p.x))) continue;
      const [l, r] = sides(g2, p.x, e.xs);
      if (l * r < 0) pts.push(point('inflection', f0, v, p, tr("$f''$ меняет знак: график меняет направление изгиба", "$f''$ changes sign: the graph changes the way it bends")));
    }
    inflection = { run: e.run, points: pts, summary: pts.length ? '' : tr('Точек перегиба нет.', 'There are no inflection points.') };
  }
  return { v, f: f0, d1, d2, diff: ds.run, zeros, extrema, inflection };
}
const latexX = (p: { x: number; node: Node | null }) => (p.node && size(p.node) <= 14 ? latex(p.node) : fmt(p.x));
