import { tr } from '../i18n';
import {
  type Eq, type Link, type Pow, type Node, type Sign, type Term, allIds, asInt, asRat, children, clone, constant, count, div, evalNum, fn, fromRat, factorsOf, flip, fresh, has,
  isZero, key, linkPairs, minus, mul, num, plus, pow, root, same, some, sum, symbols, sym, termsOf, tidy,
} from './ast';
import { MathError, NoSolution } from './errors';
import { eqLatex, latex } from './print';
import { type Rat, gcd, rAdd, rMul, rat } from './rational';
import { type Hit, distribute, expandOnce, nonNeg, nonZero, polyTerms, settle, simplifyOnce } from './rules';

export interface Step {
  /** Состояние после шага; несколько уравнений — это варианты, соединённые «или». */
  eqs: Eq[];
  text: string;
  notes: string[];
  links: Link[];
  /** id символов, которые «едут» на этом шаге: их подсвечиваем и ведём по дуге. */
  moved: string[];
  /** id символов, которые обходят остальных снизу (вторая половина при обмене частей). */
  down: string[];
  /** Номер команды; -1 — исходное уравнение. */
  action: number;
}
interface Opt { notes?: string[]; links?: Link[]; moved?: string[]; down?: string[] }

const TOO_LONG = 90;

/** Журнал шагов: хранит текущее состояние и все варианты («или»). */
export class Engine {
  steps: Step[] = [];
  action = -1;
  constructor(public eqs: Eq[]) {
    this.steps.push({ eqs, text: tr('Исходное уравнение', 'The original equation'), notes: [], links: [], moved: [], down: [], action: -1 });
  }
  get(id: string): Eq { return this.eqs.find((e) => e.id === id)!; }

  /** Заменить уравнение id на next (одно, несколько или ни одного) и записать шаг. */
  put(id: string, next: Eq[], text: string, o: Opt = {}) {
    this.eqs = this.eqs.flatMap((e) => (e.id === id ? next : [e]));
    this.steps.push({ eqs: this.eqs, text, notes: o.notes ?? [], links: o.links ?? [], moved: o.moved ?? [], down: o.down ?? [], action: this.action });
    if (this.steps.length > 400) throw new MathError(tr('Получилось слишком много шагов — остановился.', 'Too many steps, so I stopped.'));
  }
  set(id: string, left: Node, right: Node, text: string, o?: Opt) {
    this.put(id, [{ id, left: tidy(left), right: tidy(right) }], text, o);
  }
  private hit(id: string, side: 'left' | 'right', h: Hit) {
    const e = this.get(id);
    this.put(id, [{ ...e, [side]: h.node }], h.text, h);
  }
  simplify(id: string, sides: ('left' | 'right')[] = ['left', 'right']) {
    for (const s of sides)
      for (let i = 0; ; i++) {
        const h = simplifyOnce(this.get(id)[s]);
        if (!h) break;
        if (i > TOO_LONG) throw new MathError(tr('Не удалось упростить выражение за разумное число шагов.', 'Could not simplify the expression in a reasonable number of steps.'));
        this.hit(id, s, h);
      }
  }
  expandSide(id: string, side: 'left' | 'right') {
    const h = distribute(this.get(id)[side]);
    if (h) { this.hit(id, side, h); this.simplify(id, [side]); }
  }

  // ---------------------------------------------------------------- решение
  solve(id: string, v: string) {
    const start = this.get(id);
    if (!has(start.left, v) && !has(start.right, v))
      throw new MathError(tr(`В уравнении $${eqLatex(start)}$ нет переменной $${latex(sym(v))}$.`, `The equation $${eqLatex(start)}$ does not contain the variable $${latex(sym(v))}$.`));
    this.solveOne(id, v, start, { squared: 0 });
  }

  private solveOne(id: string, v: string, orig: Eq, st: { squared: number }) {
    const V = `$${latex(sym(v))}$`;
    this.simplify(id);
    for (let guard = 0; ; guard++) {
      if (guard > 60) throw cannot(v, this.get(id));
      const { left: L, right: R } = this.get(id);
      const nl = count(L, v), nr = count(R, v);
      if (!nl && !nr) return this.vanished(id, v, L, R);
      if (L.t === 'sym' && nl && !nr) break;
      if (!nl) {
        this.set(id, R, L, tr(`Меняем части местами, чтобы ${V} была слева`, `Swap the sides so that ${V} is on the left`), { moved: allIds(L), down: allIds(R) });
        continue;
      }
      const carriers = children(L).filter((c) => has(c, v)).length;
      if (!nr && isZero(R) && L.t === 'mul' && carriers > 1) { this.multi(id, v, orig, st); return; }
      if (!nr && isZero(R) && some(L, (n) => isExp(n) && has(n, v)) && this.commonFactor(id, v)) continue;
      checkExponent(L, v); checkExponent(R, v);
      if (!nr && carriers === 1) this.peel(id, v);
      else if (this.multi(id, v, orig, st) === 'done') return;
      this.simplify(id);
    }
    this.finish(id, v, orig);
  }

  /** Снять внешнюю операцию с левой части: v лежит ровно в одном её «ребёнке». */
  private peel(id: string, v: string) {
    const { left: L, right: R } = this.get(id);
    switch (L.t) {
      case 'sum': {
        const free = L.terms.find((t) => !has(t.node, v));
        if (free) return this.moveTerm(id, 'left', free);
        const t = L.terms[0];
        const rt: Term[] = isZero(R) ? [plus(R)] : termsOf(R).map((x) => ({ sign: flip(x.sign), node: x.node }));
        if (t.sign === '-') return this.set(id, t.node, sum(rt, R.t === 'sum' ? R.id : undefined), tr('Меняем знаки в обеих частях (умножаем на −1)', 'Flip the signs on both sides (multiply by −1)'));
        // ± перед v переносим на другую часть
        return this.set(id, t.node, sum([{ sign: '±', node: R }]), tr('Знак ± переносим в другую часть', 'Move the ± sign to the other side'), { links: [{ from: `${t.node.id}.s`, to: `${R.id}.s` }] });
      }
      case 'mul': {
        const f = L.factors.find((x) => !has(x, v))!;
        const rest = { ...L, factors: L.factors.filter((x) => x !== f) };
        const right = R.t === 'div' ? { ...R, den: mul([...factorsOf(R.den), f]) } : div(R, f);
        const notes = nonZero(f);
        if (isZero(R) && symbols(f).size) {
          notes.push(tr(`Если же $${latex(f)} = 0$, равенство верно при любом $${latex(sym(v))}$.`, `But if $${latex(f)} = 0$, the equation holds for every $${latex(sym(v))}$.`));
          if (this.knownZero(f))
            notes.push(tr(`Внимание: раньше мы уже получили именно $${latex(f)} = 0$. Значит, исходному условию подходит любое $${latex(sym(v))}$, а найденное значение появилось из-за умножения обеих частей.`, `Careful: we already found exactly $${latex(f)} = 0$ earlier. So every $${latex(sym(v))}$ satisfies the original condition, and this value only appeared because both sides were multiplied.`));
        }
        return this.set(id, rest, right, tr(`Множитель ${$(f)} уходит вправо и становится делителем`, `The factor ${$(f)} moves to the right and becomes a divisor`), { notes, moved: [...allIds(f), `${f.id}.d`, `${f.id}.p`] });
      }
      case 'div': {
        const inNum = has(L.num, v);
        if (!inNum && isZero(R)) throw new NoSolution(tr('Дробь равна нулю, только когда числитель равен нулю, — здесь это невозможно.', 'A fraction is zero only when its numerator is zero, which is impossible here.'));
        return this.set(id, L.num, mulRight(R, L.den), tr(`Знаменатель ${$(L.den)} уходит вправо и становится множителем`, `The denominator ${$(L.den)} moves to the right and becomes a factor`),
          { notes: nonZero(L.den), moved: [...allIds(L.den), `${L.den.id}.p`, `${L.den.id}.d`] });
      }
      case 'pow': return this.peelPow(id, L, R);
      case 'root': {
        const k = asInt(L.index), r = sgn(R);
        const notes: string[] = [];
        if (k === null) notes.push(tr(`Считаем, что $${latex(L.index)}$ — натуральное число и $${latex(R)} \\ge 0$.`, `We assume $${latex(L.index)}$ is a natural number and $${latex(R)} \\ge 0$.`));
        else if (k % 2 === 0) {
          if (r === -1) throw new NoSolution(tr(`Корень чётной степени не бывает отрицательным, а справа стоит $${latex(R)}$, поэтому решений нет.`, `An even root is never negative, but the right side is $${latex(R)}$, so there are no solutions.`));
          if (r === null) notes.push(...nonNeg(R));
        }
        const e = L.index;
        return this.set(id, L.arg, pow(R, e), tr(`Степень корня ${$(e)} превращается в показатель степени справа`, `The root index ${$(e)} becomes an exponent on the right`), { notes, moved: allIds(e), links: [{ from: L.id, to: e.id }] });
      }
      case 'fn':
        if (L.name === 'ln') return this.set(id, L.arg, pow(constant('e'), R), tr('Логарифм уходит: возводим $e$ в степень обеих частей', 'Undo the logarithm: raise $e$ to both sides'));
        throw new MathError(tr(`У уравнения с $\\${L.name}$ бесконечно много решений, формулой их эти правила не выписывают.`, `An equation with $\\${L.name}$ has infinitely many solutions, and these rules do not list them.`));
      case 'abs': {
        const r = sgn(R);
        if (r === -1) throw new NoSolution(tr('Модуль не бывает отрицательным, поэтому решений нет.', 'An absolute value is never negative, so there are no solutions.'));
        return this.set(id, L.arg, r === 0 ? R : sum([{ sign: '±', node: R }]), tr('Раскрываем модуль: подходят оба знака', 'Remove the absolute value: both signs work'),
          { notes: r === null ? nonNeg(R) : [], links: [{ from: L.id, to: `${R.id}.s` }] });
      }
      default: throw new MathError(tr('Не могу продолжить решение.', 'I cannot continue solving.'));
    }
  }

  /** Одинаковый множитель во всех слагаемых: eˣ + x·eˣ → eˣ·(1 + x). */
  private commonFactor(id: string, v: string): boolean {
    const { left: L, right: R } = this.get(id);
    const ts = termsOf(L);
    if (ts.length < 2) return false;
    const F = factorsOf(ts[0].node).find((f) => has(f, v) && ts.every((t) => factorsOf(t.node).some((g) => same(f, g))));
    if (!F) return false;
    const links: Link[] = [];
    const rest = ts.map((t): Term => {
      const fs = factorsOf(t.node), i = fs.findIndex((g) => same(F, g));
      if (fs[i] !== F) linkPairs(fs[i], F, links);
      const c = tidy(mul(fs.filter((_, j) => j !== i)));
      links.push({ from: `${t.node.id}.s`, to: `${c.id}.s` });
      return { sign: t.sign, node: c };
    });
    this.set(id, mul([F, sum(rest)]), R, tr(`Выносим общий множитель ${$(F)} за скобки`, `Factor out ${$(F)}`), { links });
    return true;
  }

  private peelPow(id: string, L: Pow, R: Node) {
    const { base, exp } = L;
    if (isExp(L)) {
      const s = sgn(R);
      if (s === 0 || s === -1) throw new NoSolution(tr(`$${latex(L)}$ всегда больше нуля, поэтому решений нет.`, `$${latex(L)}$ is always greater than zero, so there are no solutions.`));
      return this.set(id, exp, fn('ln', R), tr('Берём натуральный логарифм обеих частей', 'Take the natural logarithm of both sides'), { notes: s === null ? [tr(`Условие: $${latex(R)} > 0$.`, `Condition: $${latex(R)} > 0$.`)] : [] });
    }
    const k = asInt(exp), q = asRat(exp), r = sgn(R);
    const links = [{ from: exp.id, to: '' }];
    if (k === null && q && exp.t === 'div') {
      const [a, b] = [q.n, q.d];
      const notes = b % 2n === 0n ? [tr(`Условие: $${latex(base)} \\ge 0$${r === null ? `, $${latex(R)} \\ge 0$` : ''}.`, `Condition: $${latex(base)} \\ge 0$${r === null ? `, $${latex(R)} \\ge 0$` : ''}.`)] : [];
      if (r === -1 && (b % 2n === 0n || a % 2n === 0n)) throw new NoSolution(tr('Такая степень не бывает отрицательной, поэтому решений нет.', 'Such a power is never negative, so there are no solutions.'));
      return this.set(id, { ...L, exp: exp.num }, pow(R, exp.den), tr(`Возводим обе части в степень ${$(exp.den)}, чтобы убрать дробный показатель`, `Raise both sides to the power ${$(exp.den)} to remove the fractional exponent`), { notes, moved: allIds(exp.den) });
    }
    const rt = root(exp, R);
    links[0].to = rt.id;
    if (k !== null && k % 2 === 0) {
      if (r === -1) throw new NoSolution(tr(`Чётная степень не бывает отрицательной, а справа стоит $${latex(R)}$, поэтому действительных решений нет.`, `An even power is never negative, but the right side is $${latex(R)}$, so there are no real solutions.`));
      return this.set(id, base, r === 0 ? rt : sum([{ sign: '±', node: rt }]), tr(`Степень ${$(exp)} превращается в корень; степень чётная, поэтому берём оба знака ±`, `The power ${$(exp)} becomes a root; it is even, so we take both signs ±`),
        { links, moved: allIds(exp), notes: r === null ? nonNeg(R) : [] });
    }
    const notes = k === null
      ? [tr(`Условие: $${latex(exp)} \\ne 0$, $${latex(base)} > 0$ и $${latex(R)} > 0$.`, `Condition: $${latex(exp)} \\ne 0$, $${latex(base)} > 0$ and $${latex(R)} > 0$.`),
         tr(`Если $${latex(exp)}$ — чётное целое число, подходит ещё и противоположное значение, со знаком минус.`, `If $${latex(exp)}$ is an even integer, the opposite value (with a minus) works too.`)]
      : [];
    this.set(id, base, rt, tr(`Степень ${$(exp)} превращается в корень степени ${$(exp)}`, `The power ${$(exp)} becomes a root of index ${$(exp)}`), { links, moved: allIds(exp), notes });
  }

  /** v встречается несколько раз: собираем, раскрываем, выносим, решаем квадратное. */
  private multi(id: string, v: string, orig: Eq, st: { squared: number }): 'done' | void {
    const { left: L, right: R } = this.get(id);
    const V = $(sym(v));

    // произведение равно нулю
    if (isZero(R) && L.t === 'mul') {
      const fs = L.factors.filter((f) => has(f, v));
      if (fs.length > 1) return this.split(id, v, orig, fs, L.factors.filter((f) => !has(f, v)));
    }
    // v под дробной чертой
    const frac = [...termsOf(L), ...termsOf(R)].find((t) => t.node.t === 'div' && has(t.node, v));
    if (frac && frac.node.t === 'div') return this.clearDen(id, frac.node.den);
    // корни с v
    const isRad = (n: Node) => factorsOf(n).some((f) => f.t === 'root' && has(f, v));
    if ([L, R].some((s) => termsOf(s).some((t) => isRad(t.node)))) return this.isolateRoot(id, v, isRad, st);

    if (some(L, (n) => n.t === 'abs' && has(n, v)) || some(R, (n) => n.t === 'abs' && has(n, v)))
      throw new MathError(tr(`${V} стоит и под модулем, и вне его — такие уравнения эти правила не решают.`, `${V} appears both inside and outside an absolute value, and these rules cannot solve that.`));

    // всё с v — налево
    const right = termsOf(R).find((t) => has(t.node, v));
    if (right) return this.moveTerm(id, 'right', right);

    const vt = termsOf(L).filter((t) => has(t.node, v));
    if (vt.length > 1) {
      const parts = vt.map((t) => ({
        t,
        c: factorsOf(t.node).filter((f) => !has(f, v)),
        f: tidy(mul(factorsOf(t.node).filter((f) => has(f, v)))),
      }));
      if (parts.every((p) => same(p.f, parts[0].f))) return this.factorOut(id, v, parts);
    }
    for (const side of ['left', 'right'] as const) {
      const h = expandOnce(this.get(id)[side], v);
      if (h) return this.hit(id, side, h);
    }
    const poly = polyTerms(L, v);
    if (poly) {
      const deg = Math.max(...poly.keys());
      if (!poly.has(0) && isZero(R)) return this.factorPower(id, v, Math.min(...poly.keys()));
      if (deg === 2) {
        if (!isZero(R)) {
          if (poly.has(1) && !poly.has(0) && poly.size === 1) throw cannot(v, this.get(id));
          return this.moveTerm(id, 'right', termsOf(R)[0]);
        }
        const lead = tidy(sum(poly.get(2)!));
        if (sgn(lead) === -1)
          return this.set(id, sum(termsOf(L).map((t) => ({ sign: flip(t.sign), node: t.node })), L.t === 'sum' ? L.id : undefined), R, tr('Меняем все знаки (умножаем на −1), чтобы коэффициент при квадрате стал положительным', 'Flip all signs (multiply by −1) so that the leading coefficient is positive'));
        return this.quadratic(id, v, poly);
      }
      if (deg > 2) {
        if (!isZero(R)) return this.moveTerm(id, 'right', termsOf(R)[0]);
        if (this.guessRoot(id, v, poly, deg)) return;
        throw degreeError(v, deg);
      }
    }
    throw cannot(v, this.get(id));
  }

  /** Слагаемое t перелетает через знак равенства и меняет знак. */
  private moveTerm(id: string, from: 'left' | 'right', t: Term) {
    const e = this.get(id);
    const to = from === 'left' ? 'right' : 'left';
    const src = e[from], dst = e[to];
    const rest = termsOf(src).filter((x) => x.node !== t.node);
    const a = rest.length ? sum(rest, src.t === 'sum' ? src.id : undefined) : num(0);
    const moved: Term = { sign: flip(t.sign), node: t.node };
    const b = isZero(dst) ? sum([moved]) : sum([...termsOf(dst), moved], dst.t === 'sum' ? dst.id : undefined);
    const [left, right] = from === 'left' ? [a, b] : [b, a];
    this.set(id, left, right, tr(`Переносим ${$(t.node)} в другую часть и меняем знак: был $${tex(t.sign)}$, стал $${tex(moved.sign)}$`, `Move ${$(t.node)} to the other side and flip its sign from $${tex(t.sign)}$ to $${tex(moved.sign)}$`),
      { moved: [...allIds(t.node), `${t.node.id}.s`, `${t.node.id}.p`] });
  }

  private factorOut(id: string, v: string, parts: { t: Term; c: Node[]; f: Node }[]) {
    const { left: L, right: R } = this.get(id);
    // остаётся множитель, ближайший к новому месту; остальные вливаются в него по дуге
    const F = parts.at(-1)!.f, rest = parts.slice(0, -1), links: Link[] = [];
    rest.forEach((p) => linkPairs(p.f, F, links));
    const coef = sum(parts.map((p) => {
      const c = p.c.length ? tidy(mul(p.c)) : num(1);
      links.push({ from: `${p.t.node.id}.s`, to: `${c.id}.s` });
      return { sign: p.t.sign, node: c };
    }));
    rest.forEach((p) => links.push({ from: `${p.f.id}.p`, to: `${F.id}.p` }));
    const free = termsOf(L).filter((t) => !has(t.node, v));
    this.set(id, sum([plus(mul([coef, F])), ...free], L.t === 'sum' ? L.id : undefined), R, tr(`Выносим общий множитель ${$(F)} за скобки`, `Factor out ${$(F)}`), { links, moved: rest.flatMap((p) => allIds(p.f)) });
  }

  private factorPower(id: string, v: string, k: number) {
    const { left: L, right: R } = this.get(id);
    const links: Link[] = [];
    let F: Node | null = null;
    const rest = termsOf(L).map((t): Term => {
      const out: Node[] = [];
      for (const f of factorsOf(t.node)) {
        const e = f.t === 'pow' && f.base.t === 'sym' && f.base.name === v ? asInt(f.exp)! : f.t === 'sym' && f.name === v ? 1 : 0;
        if (!e) { out.push(f); continue; }
        const x = f.t === 'pow' ? f.base : f;
        if (!F) F = k === 1 ? clone(x, links) : pow(clone(x, links), num(k));
        else links.push({ from: x.id, to: (F.t === 'pow' ? F.base : F).id });
        if (e - k === 1) out.push(x);
        else if (e > k) out.push(pow(x, num(e - k, f.t === 'pow' ? f.exp.id : undefined)));
      }
      const node = out.length ? tidy(mul(out)) : num(1);
      links.push({ from: `${t.node.id}.s`, to: `${node.id}.s` });
      return { sign: t.sign, node };
    });
    this.set(id, mul([F!, sum(rest)]), R, tr(`Выносим $${latex(k === 1 ? sym(v) : pow(sym(v), num(k)))}$ за скобки`, `Factor out $${latex(k === 1 ? sym(v) : pow(sym(v), num(k)))}$`), { links });
  }

  private split(id: string, v: string, orig: Eq, fs: Node[], free: Node[]) {
    const e = this.get(id), links: Link[] = [];
    const next = fs.map((f, i): Eq => {
      const eid = i ? fresh() : id;
      if (i) links.push({ from: id, to: eid });
      return { id: eid, left: f, right: i ? clone(e.right, links) : e.right };
    });
    this.put(id, next, tr('Произведение равно нулю, когда хотя бы один множитель равен нулю', 'A product is zero when at least one factor is zero'), { links, notes: free.flatMap(nonZero) });
    for (const n of next) this.branch(n.id, () => this.solveOne(n.id, v, orig, { squared: 0 }));
    return 'done' as const;
  }
  /** Решить один вариант; если в нём нет решений, а другие варианты есть — просто убрать его. */
  branch(id: string, f: () => void) {
    try { f(); } catch (err) {
      if (!(err instanceof NoSolution) || this.eqs.length < 2) throw err;
      this.put(id, [], tr(`Этот вариант отпадает. ${err.message}`, `This case drops out. ${err.message}`));
    }
  }

  private clearDen(id: string, den: Node) {
    const e = this.get(id), links: Link[] = [];
    let used = false;
    const side = (n: Node): Node => isZero(n) ? n : sum(termsOf(n).map((t): Term => {
      if (t.node.t === 'div' && same(t.node.den, den)) return { sign: t.sign, node: t.node.num };
      const d = used ? clone(den, links) : den;
      used = true;
      return { sign: t.sign, node: t.node.t === 'mul' ? mul([...t.node.factors, d]) : mul([t.node, d]) };
    }), n.t === 'sum' ? n.id : undefined);
    this.set(id, side(e.left), side(e.right), tr(`Умножаем всё на знаменатель ${$(den)}, чтобы убрать дробь`, `Multiply everything by the denominator ${$(den)} to clear the fraction`), { links, notes: nonZero(den), moved: allIds(den) });
  }

  private isolateRoot(id: string, v: string, isRad: (n: Node) => boolean, st: { squared: number }) {
    const { left: L, right: R } = this.get(id);
    if (!termsOf(L).some((t) => isRad(t.node)))
      return this.set(id, R, L, tr('Меняем части местами, чтобы корень был слева', 'Swap the sides so that the root is on the left'), { moved: allIds(L), down: allIds(R) });
    const rad = termsOf(L).find((t) => isRad(t.node))!;
    const other = termsOf(L).find((t) => t.node !== rad.node);
    if (other) return this.moveTerm(id, 'left', other);
    const rt = factorsOf(rad.node).find((f) => f.t === 'root' && has(f, v)) as Extract<Node, { t: 'root' }>;
    const k = asInt(rt.index);
    if (k === null || k > 3 || st.squared++ > 2) throw cannot(v, this.get(id));
    const links: Link[] = [];
    const e1 = num(k), e2 = num(k);
    this.set(id, pow(L, e1), pow(R, e2), tr(`Возводим обе части в степень ${k}, чтобы убрать корень`, `Raise both sides to the power ${k} to remove the root`),
      { links, notes: k % 2 === 0 ? [tr('При возведении в чётную степень могут появиться посторонние корни — в конце проверяем подстановкой.', 'Raising to an even power may add false solutions, so we check at the end.')] : [] });
  }

  /** Подбираем рациональный корень r и делим многочлен на (v − r). */
  private guessRoot(id: string, v: string, poly: Map<number, Term[]>, deg: number): boolean {
    const { right: R } = this.get(id);
    const cs: Rat[] = [];
    for (let d = 0; d <= deg; d++) {
      let c = rat(0n);
      for (const t of poly.get(d) ?? []) {
        const q = asRat(t.node);
        if (!q || (t.sign !== '+' && t.sign !== '-')) return false;
        c = rAdd(c, t.sign === '-' ? rat(-q.n, q.d) : q);
      }
      cs.push(c);
    }
    const lcm = cs.reduce((m, c) => (m / gcd(m, c.d)) * c.d, 1n);
    const last = cs[0].n * (lcm / cs[0].d), lead = cs[deg].n * (lcm / cs[deg].d);
    for (const p of divisors(last)) for (const q of divisors(lead)) for (const s of [1n, -1n]) {
      const r = rat(s * p, q);
      if (r.d !== q) continue;
      // схема Горнера
      const out: Rat[] = [];
      let acc = rat(0n);
      for (let d = deg; d >= 0; d--) { acc = rAdd(rMul(acc, r), cs[d]); out.push(acc); }
      if (acc.n !== 0n) continue;
      const abs1 = (x: Rat) => fromRat(rat(x.n < 0n ? -x.n : x.n, x.d));
      const quot: Term[] = [];
      for (let i = 0; i < deg; i++) {
        const c = out[i], d = deg - 1 - i;
        if (c.n === 0n) continue;
        const x = d === 0 ? null : d === 1 ? sym(v) : pow(sym(v), num(d));
        const k = abs1(c), one = c.d === 1n && (c.n === 1n || c.n === -1n);
        quot.push({ sign: c.n < 0n ? '-' : '+', node: !x ? k : one ? x : mul([k, x]) });
      }
      const linear = sum([plus(sym(v)), { sign: r.n > 0n ? '-' : '+', node: abs1(r) }]);
      const X = latex(sym(v)), at = latex(fromRat(r));
      this.set(id, mul([linear, sum(quot)]), R, tr(
        `Подбираем корень: при $${X} = ${at}$ левая часть равна нулю. Значит, она делится на $${latex(linear)}$: делим столбиком`,
        `Guess a root: at $${X} = ${at}$ the left side is zero. So it is divisible by $${latex(linear)}$: do the long division`));
      return true;
    }
    return false;
  }

  private quadratic(id: string, v: string, poly: Map<number, Term[]>) {
    const { left: L } = this.get(id);
    const links: Link[] = [];
    const coef = (d: number) => tidy(sum(poly.get(d) ?? []));
    const a = coef(2), b = coef(1), c = coef(0);
    const cp = (n: Node) => clone(n, links);
    const disc = sum([plus(pow(cp(b), num(2))), minus(mul([num(4), a, c]))]);
    const x = L.t === 'sum' ? firstSym(L, v) : sym(v);
    const right = div(sum([minus(b), { sign: '±', node: root(num(2), disc) }]), mul([num(2), cp(a)]));
    const notes = [tr(`Здесь $a = ${latex(a)}$, $b = ${latex(b)}$, $c = ${latex(c)}$.`, `Here $a = ${latex(a)}$, $b = ${latex(b)}$, $c = ${latex(c)}$.`), ...nonZero(a)];
    notes.push(...nonNeg(settle(disc)));
    this.set(id, x, right, tr('Это квадратное уравнение, применяем формулу $\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$', 'This is a quadratic equation, so use the formula $\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$'), { links, notes });
  }

  private vanished(id: string, v: string, L: Node, R: Node) {
    const V = $(sym(v));
    if (same(L, R)) throw new MathError(tr(`${V} сократилась, осталось верное равенство $${eqLatex(this.get(id))}$. Значит, подходит любое допустимое значение ${V}.`, `${V} cancelled out, leaving the true statement $${eqLatex(this.get(id))}$. So every allowed value of ${V} works.`));
    if (!symbols(L).size && !symbols(R).size) throw new NoSolution(tr(`${V} сократилась, осталось неверное равенство $${latex(L)} = ${latex(R)}$. Решений нет.`, `${V} cancelled out, leaving the false statement $${latex(L)} = ${latex(R)}$. There are no solutions.`));
    throw new MathError(tr(`${V} сократилась, и выразить её нельзя: осталось $${eqLatex(this.get(id))}$.`, `${V} cancelled out and cannot be isolated: we are left with $${eqLatex(this.get(id))}$.`));
  }

  /** Получилось v = R: разделяем ±, проверяем подстановкой. */
  private finish(id: string, v: string, orig: Eq) {
    const e = this.get(id);
    if (symbols(e.right).size) return;
    const hasPm = some(e.right, (n) => n.t === 'sum' && n.terms.some((t) => t.sign === '±' || t.sign === '∓'));
    const origNumeric = symbols(orig.left).size + symbols(orig.right).size <= 2 && [...symbols(orig.left), ...symbols(orig.right)].every((s) => s === v);
    const ok = (pm: 1 | -1) => {
      if (!origNumeric) return true;
      const x = evalNum(e.right, {}, pm);
      // исходное уравнение само может содержать ±, тогда годится любой из знаков
      return ([1, -1] as const).some((s) => {
        const a = evalNum(orig.left, { [v]: x }, s), b = evalNum(orig.right, { [v]: x }, s);
        return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
      });
    };
    const show = (n: Node) => `$${latex(sym(v))} = ${latex(n)}$`;
    if (!hasPm) {
      if (!ok(1)) throw new NoSolution(tr(`${show(e.right)} — посторонний корень: подстановка в исходное уравнение не даёт верного равенства.`, `${show(e.right)} is a false solution: it does not satisfy the original equation.`));
      return this.dedupe(id);
    }
    const good = ([1, -1] as const).filter(ok);
    if (!good.length) throw new NoSolution(tr('Оба найденных значения посторонние: подстановка в исходное уравнение не даёт верного равенства.', 'Both values are false solutions: they do not satisfy the original equation.'));
    const irrational = some(e.right, (n) => n.t === 'root' || n.t === 'const' || n.t === 'fn');
    if (irrational && good.length === 2) return;
    const links: Link[] = [];
    const next = ([1, -1] as const).map((pm, i): Eq => {
      if (!i) return { id, left: e.left, right: tidy(pickSign(e.right, pm)) };
      const eid = fresh();
      links.push({ from: id, to: eid });
      return { id: eid, left: clone(e.left, links), right: tidy(pickSign(clone(e.right, links), pm)) };
    });
    this.put(id, next, tr('Записываем оба варианта отдельно', 'Write the two cases separately'), { links });
    for (const n of next) this.branch(n.id, () => {
      this.simplify(n.id);
      const pm = n === next[0] ? 1 : -1;
      if (!good.includes(pm)) throw new NoSolution(tr(`${show(this.get(n.id).right)} — посторонний корень: подстановка в исходное уравнение не даёт верного равенства.`, `${show(this.get(n.id).right)} is a false solution: it does not satisfy the original equation.`));
      this.dedupe(n.id);
    });
  }
  private dedupe(id: string) {
    const e = this.get(id);
    const twin = this.eqs.find((x) => x.id !== id && key(x.left) === key(e.left) && key(x.right) === key(e.right));
    if (!twin) return;
    const links: Link[] = [{ from: id, to: twin.id }];
    linkPairs(e.left, twin.left, links); linkPairs(e.right, twin.right, links);
    this.put(id, [], tr('Варианты совпали — оставляем один', 'The cases are the same, keep one'), { links });
  }
  /** Было ли раньше получено равенство, из которого следует f = 0? */
  private knownZero(f: Node): boolean {
    const k = key(f);
    return this.steps.some((s) => s.eqs.length === 1 && [[s.eqs[0].left, s.eqs[0].right], [s.eqs[0].right, s.eqs[0].left]]
      .some(([a, b]) => key(tidy(sum([plus(a), minus(b)]))) === k));
  }
}

const $ = (n: Node) => `$${latex(n)}$`;
const tex = (s: Sign) => ({ '+': '+', '-': '-', '±': '\\pm', '∓': '\\mp' })[s];
const mulRight = (r: Node, f: Node): Node => (r.t === 'div' ? { ...r, num: mul([...factorsOf(r.num), f]) } : mul([...factorsOf(r), f], r.t === 'mul' ? r.id : undefined));

/** Знак числового выражения: -1, 0, 1; null — если есть переменные или ±. */
function sgn(n: Node): -1 | 0 | 1 | null {
  if (symbols(n).size || some(n, (x) => x.t === 'sum' && x.terms.some((t) => /[±∓]/.test(t.sign)))) return null;
  const x = evalNum(n, {});
  return Number.isNaN(x) ? null : Math.abs(x) < 1e-12 ? 0 : x < 0 ? -1 : 1;
}
/** e в степени с переменной и подобные: снимается логарифмом. */
const isExp = (n: Node): boolean => n.t === 'pow' && n.base.t === 'const' && symbols(n.exp).size > 0;
function divisors(n: bigint): bigint[] {
  n = n < 0n ? -n : n;
  const out: bigint[] = [];
  for (let i = 1n; i <= n && i <= 2000n; i++) if (n % i === 0n) out.push(i);
  return out;
}
export function pickSign(n: Node, pm: 1 | -1): Node {
  if (n.t === 'sum') return { ...n, terms: n.terms.map((t) => ({ sign: t.sign === '±' ? (pm > 0 ? '+' : '-') : t.sign === '∓' ? (pm > 0 ? '-' : '+') : t.sign, node: pickSign(t.node, pm) })) };
  if (n.t === 'div') return { ...n, num: pickSign(n.num, pm), den: pickSign(n.den, pm) };
  if (n.t === 'mul') return { ...n, factors: n.factors.map((f) => pickSign(f, pm)) };
  if (n.t === 'pow') return { ...n, base: pickSign(n.base, pm) };
  if (n.t === 'root' || n.t === 'abs' || n.t === 'fn') return { ...n, arg: pickSign(n.arg, pm) } as Node;
  return n;
}
function firstSym(n: Node, v: string): Node {
  let r: Node | null = null;
  some(n, (x) => x.t === 'sym' && x.name === v && ((r = x), true));
  return r!;
}
function checkExponent(n: Node, v: string) {
  const V = $(sym(v));
  if (some(n, (x) => x.t === 'pow' && x.base.t !== 'const' && has(x.exp, v))) {
    const outside = count(n, v) > countIn(n, v);
    throw new MathError(outside
      ? tr(`Не могу выразить ${V}: она стоит и в показателе степени, и вне его. Такое уравнение не решается обычными алгебраическими действиями — только численно или через особые функции.`, `I cannot isolate ${V}: it appears both in an exponent and outside it. Such an equation has no ordinary algebraic solution, only a numerical one or one with special functions.`)
      : tr(`Не могу выразить ${V}: она стоит в показателе степени. Для этого нужен логарифм, а его нет среди доступных правил.`, `I cannot isolate ${V}: it is in an exponent. That needs a logarithm, which is not among the available rules.`));
  }
  if (some(n, (x) => x.t === 'root' && has(x.index, v)))
    throw new MathError(tr(`Не могу выразить ${V}: она стоит в показателе корня. Для этого нужен логарифм, а его нет среди доступных правил.`, `I cannot isolate ${V}: it is in a root index. That needs a logarithm, which is not among the available rules.`));
}
const countIn = (n: Node, v: string): number => (n.t === 'pow' ? count(n.exp, v) + countIn(n.base, v) : children(n).reduce((s, c) => s + countIn(c, v), 0));
const degreeError = (v: string, d: number) => new MathError(tr(`Получилось уравнение степени ${d} относительно $${latex(sym(v))}$. Эти правила решают уравнения первой и второй степени, а выше — только если корень легко подобрать.`, `This is an equation of degree ${d} in $${latex(sym(v))}$. These rules solve degree one and two, and higher ones with a root that is easy to guess.`));
const cannot = (v: string, e: Eq) => new MathError(tr(`Не получилось выразить $${latex(sym(v))}$ из $${eqLatex(e)}$: этими правилами переменную не собрать в одном месте.`, `I could not isolate $${latex(sym(v))}$ in $${eqLatex(e)}$: these rules cannot bring the variable together in one place.`));
