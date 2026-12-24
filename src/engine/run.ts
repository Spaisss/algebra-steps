import { tr } from '../i18n';
import { type Eq, type Node, asInt, asRat, clone, div, evalNum, has, minus, mul, plus, pow, root, some, sum, symbols, tidy, allIds, termsOf } from './ast';
import { MathError, NoSolution } from './errors';
import { arithStep } from './arith';
import { parseEquation, parseExpr, parseProblem } from './parse';
import { latex, stateLatex } from './print';
import { distribute, nonNeg, nonZero, rewrite, simplifyOnce } from './rules';
import { Engine, type Step } from './solve';

export type { Step } from './solve';
type Side = 'left' | 'right';
export interface Action { src: string; name: string; arg: Node | null; variable?: string; side?: Side }
export interface RunResult {
  steps: Step[];
  /** Автоматический режим: итог в LaTeX, найденные переменные и та, что выражали. */
  answer?: string;
  variables?: string[];
  variable?: string;
  actions: string[];
  /** action — номер команды с ошибкой (-1: ошибка в уравнении или в записи команд). */
  error?: { message: string; action: number };
}

const NAMES: Record<string, string> = { solve: 'Solve', add: 'add', sub: 'sub', mul: 'mul', div: 'div', pow: 'pow', root: 'root', swap: 'swap' };
const HELP = () => `${tr('Доступны', 'Available')}: Solve(x), add(a), sub(a), mul(a), div(a), pow(n), root(n), swap.`;
const NEEDS = (): Record<string, string> => ({ Solve: tr('переменная, например Solve(x)', 'a variable, e.g. Solve(x)'), add: tr('что прибавить, например add(5)', 'what to add, e.g. add(5)'), sub: tr('что вычесть, например sub(5)', 'what to subtract, e.g. sub(5)'),
  mul: tr('на что умножить, например mul(z+5)', 'what to multiply by, e.g. mul(z+5)'), div: tr('на что разделить, например div(2)', 'what to divide by, e.g. div(2)'), pow: tr('степень, например pow(2)', 'the power, e.g. pow(2)'), root: tr('степень корня, например root(2)', 'the root index, e.g. root(2)') });

export function parseAction(raw: string): Action {
  const src = raw.trim();
  if (!src) throw new MathError(tr('Пустая команда: проверьте, нет ли лишнего >>.', 'Empty command: check for an extra >>.'));
  const m = /^([a-zA-Z\u0400-\u04ff]+)\s*([\s\S]*)$/.exec(src);
  if (!m) throw new MathError(tr(`Не понимаю команду «${src}». ${HELP()}`, `I do not understand the command “${src}”. ${HELP()}`));
  const name = NAMES[m[1].toLowerCase()];
  if (!name) throw new MathError(tr(`Нет команды «${m[1]}». ${HELP()}`, `There is no command “${m[1]}”. ${HELP()}`));
  let rest = m[2].trim();
  let inner: string | null = null;
  if (rest[0] === '(') {
    let d = 0, i = 0;
    for (; i < rest.length; i++) {
      if (rest[i] === '(') d++;
      else if (rest[i] === ')' && --d === 0) break;
    }
    if (d) throw new MathError(tr(`В команде «${src}» не закрыта скобка.`, `A bracket is not closed in “${src}”.`));
    inner = rest.slice(1, i).trim();
    rest = rest.slice(i + 1).trim();
  }
  let side: Side | undefined;
  if (rest) {
    const s = /^\.\s*(left|right)\s*(\(\s*\))?$/i.exec(rest);
    if (!s) throw new MathError(tr(`Лишнее в команде «${src}»: «${rest}». После скобок можно добавить только .left() или .right(), а между командами нужен знак >>.`, `Unexpected text in “${src}”: “${rest}”. Only .left() or .right() may follow the brackets, and commands are separated by >>.`));
    side = s[1].toLowerCase() as Side;
  }
  if (side && (name === 'Solve' || name === 'swap')) throw new MathError(tr(`${name} всегда работает со всем уравнением, .${side}() здесь не нужен.`, `${name} always works on the whole equation, .${side}() is not needed here.`));
  if (name === 'swap') {
    if (inner) throw new MathError(tr('swap просто меняет части местами, в скобках ничего писать не нужно.', 'swap just exchanges the sides, it takes nothing in brackets.'));
    return { src, name, arg: null };
  }
  if (!inner) throw new MathError(tr(`Команде ${name} нужно значение в скобках: ${NEEDS()[name]}.`, `${name} needs a value in brackets: ${NEEDS()[name]}.`));
  let arg: Node;
  try { arg = parseExpr(inner); } catch (e) {
    if (e instanceof MathError) throw new MathError(tr(`Ошибка внутри скобок «${src}». ${e.message}`, `Error inside the brackets of “${src}”. ${e.message}`));
    throw e;
  }
  if (name === 'Solve') {
    if (arg.t !== 'sym') throw new MathError(tr(`Solve ждёт одну переменную, например Solve(x), а получил «${inner}».`, `Solve expects a single variable, e.g. Solve(x), but got “${inner}”.`));
    return { src, name, arg, variable: arg.name };
  }
  return { src, name, arg, side };
}

const $ = (n: Node) => `$${latex(n)}$`;
const VERB: Record<string, (a: string) => string> = {
  add: (a) => tr(`Прибавляем ${a}`, `Add ${a}`), sub: (a) => tr(`Вычитаем ${a}`, `Subtract ${a}`), mul: (a) => tr(`Умножаем на ${a}`, `Multiply by ${a}`), div: (a) => tr(`Делим на ${a}`, `Divide by ${a}`),
  pow: (a) => tr(`Возводим в степень ${a}`, `Raise to the power ${a}`), root: (a) => tr(`Извлекаем корень степени ${a}`, `Take the root of index ${a}`),
};

function apply(en: Engine, id: string, a: Action) {
  const e = en.get(id);
  const A = a.arg!;
  const sides: Side[] = a.side ? [a.side] : ['left', 'right'];
  const notes: string[] = [];
  const constant = !symbols(A).size;
  const value = constant ? evalNum(A, {}) : NaN;
  const zero = constant && Math.abs(value) < 1e-12;
  if (constant && Number.isNaN(value)) throw new MathError(tr(`Значение ${$(A)} не определено.`, `The value of ${$(A)} is undefined.`));
  const q = asRat(A);
  const numeric = (n: Node) => (symbols(n).size || hasPm(n) ? null : evalNum(n, {}));

  switch (a.name) {
    case 'mul':
      if (zero) throw new MathError(tr('Умножать обе части на ноль нельзя: получится 0 = 0, и уравнение потеряется.', 'You cannot multiply both sides by zero: you would get 0 = 0 and lose the equation.'));
      if (!constant) notes.push(tr(`Если $${latex(A)} = 0$, обе части обращаются в ноль, поэтому могут появиться лишние решения.`, `If $${latex(A)} = 0$, both sides become zero, so extra solutions may appear.`));
      break;
    case 'div':
      if (zero) throw new MathError(tr('На ноль делить нельзя.', 'You cannot divide by zero.'));
      if (!constant) notes.push(...nonZero(A), tr(`Случай $${latex(A)} = 0$ нужно проверить отдельно: при делении такое решение теряется.`, `Check the case $${latex(A)} = 0$ separately: dividing loses that solution.`));
      break;
    case 'pow':
      if (zero) throw new MathError(tr('Нулевая степень превратит уравнение в 1 = 1, и оно потеряется.', 'The zeroth power turns the equation into 1 = 1 and loses it.'));
      if (q && q.d === 1n && q.n % 2n === 0n) notes.push(tr('Чётная степень стирает знаки, поэтому могут появиться лишние решения.', 'An even power erases signs, so extra solutions may appear.'));
      if (q && q.n < 0n) notes.push(tr('Отрицательная степень: обе части не должны быть равны нулю.', 'Negative power: neither side may be zero.'));
      for (const s of sides) {
        const x = numeric(e[s]);
        if (x !== null && x < 0 && (!q || q.d % 2n === 0n)) throw new MathError(tr(`Слева или справа стоит отрицательное число $${latex(e[s])}$: степень $${latex(A)}$ от него не определена в действительных числах.`, `One side is the negative number $${latex(e[s])}$: its power $${latex(A)}$ is not a real number.`));
      }
      if (!q) notes.push(tr(`Считаем, что степень $${latex(A)}$ не равна нулю, а обе части положительны.`, `We assume the power $${latex(A)}$ is not zero and both sides are positive.`));
      else if (q.d % 2n === 0n) notes.push(tr('Дробная степень с чётным знаменателем: обе части должны быть неотрицательны.', 'Fractional power with an even denominator: both sides must be nonnegative.'));
      break;
    case 'root': {
      const k = asInt(A);
      if (zero) throw new MathError(tr('Корня нулевой степени не бывает.', 'There is no zeroth root.'));
      if (constant && (k === null || k < 1)) throw new MathError(tr(`Степень корня должна быть натуральным числом: 2, 3, 4… А здесь $${latex(A)}$.`, `The root index must be a natural number: 2, 3, 4… Here it is $${latex(A)}$.`));
      if (k !== null && k % 2 === 0) {
        for (const s of sides) {
          const x = numeric(e[s]);
          if (x !== null && x < 0) throw new NoSolution(tr(`Нельзя извлечь корень чётной степени из отрицательного числа $${latex(e[s])}$.`, `You cannot take an even root of the negative number $${latex(e[s])}$.`));
        }
        notes.push(...sides.flatMap((s) => nonNeg(e[s])));
      }
      if (!constant) notes.push(tr(`Считаем, что $${latex(A)}$ — натуральное число, а обе части положительны.`, `We assume $${latex(A)}$ is a natural number and both sides are positive.`));
    }
  }
  const neutral = q && ((a.name === 'add' || a.name === 'sub') ? q.n === 0n : q.n === q.d);
  if (neutral) notes.push(tr('Это действие ничего не меняет.', 'This action changes nothing.'));
  if (a.side) notes.push(a.side === 'left'
    ? tr('Внимание: действие применено только к левой части, поэтому равенство может перестать быть верным.', 'Careful: this was applied to the left side only, so the equation may no longer hold.')
    : tr('Внимание: действие применено только к правой части, поэтому равенство может перестать быть верным.', 'Careful: this was applied to the right side only, so the equation may no longer hold.'));

  const next: Eq = { ...e };
  const moved: string[] = [];
  for (const s of sides) {
    const n = e[s], c = clone(A);
    moved.push(...allIds(c));
    next[s] = tidy(
      a.name === 'add' ? sum([...termsOf(n), plus(c)], n.t === 'sum' ? n.id : undefined)
      : a.name === 'sub' ? sum([...termsOf(n), minus(c)], n.t === 'sum' ? n.id : undefined)
      : a.name === 'mul' ? mul(n.t === 'mul' ? [...n.factors, c] : [n, c], n.t === 'mul' ? n.id : undefined)
      : a.name === 'div' ? div(n, c)
      : a.name === 'pow' ? pow(n, c)
      : root(c, n));
  }
  const pick = (l: string, r: string, both: string) => (a.side ? (a.side === 'left' ? l : r) : both);
  const where = tr(
    a.name === 'add' ? pick('только к левой части', 'только к правой части', 'к обеим частям')
    : a.name === 'sub' || a.name === 'root' ? pick('только из левой части', 'только из правой части', 'из обеих частей')
    : pick('только левую часть', 'только правую часть', 'обе части'),
    pick('(left side only)', '(right side only)', '(both sides)'));
  const verb = VERB[a.name]($(A));
  en.put(id, [next], `${verb} ${where}`, { notes, moved });
  en.simplify(id, sides);
  // (x/2+3)·2 → x+6: скобку раскрываем, только если это упрощает запись
  if (a.name === 'mul')
    for (const s of sides) {
      const n = en.get(id)[s];
      if (n.t === 'mul' && (constant || n.factors.some((f) => f.t === 'sum' && f.terms.some((t) => t.node.t === 'div')))) en.expandSide(id, s);
    }
}
const hasPm = (n: Node) => some(n, (x) => x.t === 'sum' && x.terms.some((t) => t.sign === '±' || t.sign === '∓'));

export function run(source: string, script: string): RunResult {
  let en: Engine;
  try { en = new Engine([parseEquation(source)]); } catch (e) {
    if (e instanceof MathError) return { steps: [], actions: [], error: { message: e.message, action: -1 } };
    throw e;
  }
  const fail = (message: string, action: number): RunResult => ({ steps: en.steps, actions: names, error: { message, action } });
  let names: string[] = [];
  const parts = script.replace(/≫|»/g, '>>').split('>>').map((s) => s.trim());
  if (parts.length === 1 && !parts[0]) return { steps: en.steps, actions: [] };
  names = parts;
  // сначала проверяем запись всех команд, чтобы не анимировать половину цепочки с опечаткой
  const actions: Action[] = [];
  for (let i = 0; i < parts.length; i++) {
    try { actions.push(parseAction(parts[i])); } catch (e) {
      if (e instanceof MathError) return { steps: en.steps.slice(0, 1), actions: names, error: { message: tr(`Команда ${i + 1}. ${e.message}`, `Command ${i + 1}. ${e.message}`), action: i } };
      throw e;
    }
  }
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    en.action = i;
    try {
      if (a.name === 'Solve' && !en.eqs.some((e) => has(e.left, a.variable!) || has(e.right, a.variable!)))
        throw new MathError(tr(`В уравнении $${stateLatex(en.eqs)}$ нет переменной $${latex(a.arg!)}$.`, `The equation $${stateLatex(en.eqs)}$ does not contain the variable $${latex(a.arg!)}$.`));
      for (const { id } of [...en.eqs]) {
        if (!en.get(id)) continue;
        if (a.name === 'swap') {
          const e = en.get(id);
          en.put(id, [{ ...e, left: e.right, right: e.left }], tr('Меняем левую и правую части местами', 'Swap the left and right sides'), { moved: allIds(e.left), down: allIds(e.right) });
        } else if (a.name === 'Solve') en.branch(id, () => en.solve(id, a.variable!));
        else en.branch(id, () => apply(en, id, a));
      }
    } catch (e) {
      if (e instanceof MathError) return fail(e.message, i);
      if (e instanceof RangeError) return fail(tr('Выражение получилось слишком большим.', 'The expression became too large.'), i);
      throw e;
    }
  }
  return { steps: en.steps, actions: names };
}

/** Упростить одну часть: сначала считаем числа по школьному порядку, потом буквы. */
function reduce(en: Engine, id: string, side: Side) {
  for (let i = 0; ; i++) {
    const n = en.get(id)[side];
    const h = rewrite(n, (x) => (symbols(x).size ? null : arithStep(x))) ?? arithStep(n) ?? simplifyOnce(n) ?? rewrite(n, distribute);
    if (!h) return;
    if (i > 90) throw new MathError(tr('Пример слишком длинный: не получилось досчитать за разумное число шагов.', 'This problem is too long to finish in a reasonable number of steps.'));
    en.put(id, [{ ...en.get(id), [side]: tidy(h.node) }], h.text, h);
  }
}

/** Решить без команд: пример — посчитать, уравнение — выразить переменную. */
export function auto(source: string, variable?: string): RunResult {
  let en: Engine;
  try { en = new Engine([parseProblem(source)]); } catch (e) {
    if (e instanceof MathError) return { steps: [], actions: [], error: { message: e.message, action: -1 } };
    throw e;
  }
  const start = en.eqs[0];
  const variables = [...symbols(start.right, symbols(start.left))];
  const v = variable && variables.includes(variable) ? variable : ['x', 'y', 'z', 't'].find((c) => variables.includes(c)) ?? variables[0];
  if (start.bare) en.steps[0] = { ...en.steps[0], text: tr('Исходный пример', 'The original problem') };
  en.action = 0;
  try {
    if (start.bare) {
      reduce(en, start.id, 'left');
      return { steps: en.steps, actions: [], answer: latex(en.eqs[0].left) + approx(en.eqs[0].left) };
    }
    if (!v) {
      reduce(en, start.id, 'left'); reduce(en, start.id, 'right');
      const { left, right } = en.eqs[0];
      const ok = Math.abs(evalNum(left, {}) - evalNum(right, {})) < 1e-9;
      return { steps: en.steps, actions: [], answer: `\\text{${ok ? tr('равенство верное', 'the equality is true') : tr('равенство неверное', 'the equality is false')}}` };
    }
    en.solve(start.id, v);
    return { steps: en.steps, actions: [], answer: stateLatex(en.eqs), variables, variable: v };
  } catch (e) {
    const message = e instanceof MathError ? e.message : e instanceof RangeError ? tr('Числа получились слишком большими.', 'The numbers became too large.') : null;
    if (message === null) throw e;
    return { steps: en.steps, actions: [], variables: start.bare ? [] : variables, variable: v, error: { message, action: 0 } };
  }
}

/** «≈ 7,071» рядом с корнями и прочими некруглыми ответами. */
function approx(n: Node): string {
  if (symbols(n).size || asRat(n)) return '';
  const x = evalNum(n, {});
  return Number.isFinite(x) ? ` \\approx ${Number(x.toFixed(4))}` : '';
}
