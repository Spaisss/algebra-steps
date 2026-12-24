import { describe, expect, it } from 'vitest';
import { type Eq, type Node, allIds, evalNum } from './ast';
import { parseEquation, parseExpr } from './parse';
import { latex, stateText, text } from './print';
import { type RunResult, auto, run } from './run';

const trace = (r: RunResult) => r.steps.map((s) => stateText(s.eqs));
const last = (src: string, acts: string) => {
  const r = run(src, acts);
  if (r.error) return `! ${r.error.message}`;
  return stateText(r.steps.at(-1)!.eqs);
};
const err = (src: string, acts = '') => run(src, acts).error?.message ?? 'нет ошибки';
const MAIN = ['x^y+y^2=90', 'Solve(x) >> mul(z+5) >> Solve(z)'] as const;

describe('разбор и печать', () => {
  it.each([
    ['x^y+y^2', 'x^y+y^2'], ['2x', '2*x'], ['1/2x', '1/2*x'], ['1/(2x)', '1/(2*x)'], ['-x^2', '-x^2'], ['(-x)^2', '(-x)^2'],
    ['2^3^2', '2^(3^2)'], ['a-(b-c)', 'a-(b-c)'], ['a+(b-c)', 'a+b-c'], ['2^-1', '2^(-1)'], ['0.50x', '0.50*x'], ['|x-1|', 'abs(x-1)'],
    ['2|x|+1', '2*abs(x)+1'], ['sqrt(x+1)', 'sqrt(x+1)'], ['root(x, 3)', 'root(x, 3)'], ['x²', 'x^2'], ['alpha*x', 'alpha*x'],
  ])('текст %s', (a, b) => expect(text(parseExpr(a))).toBe(b));
  it.each([
    ['x^{y}+y^2', 'x^y+y^2'], ['\\frac12x', '1/2*x'], ['\\frac{x+1}{2}', '(x+1)/2'], ['x^23', 'x^2*3'], ['\\sqrt[y]{90-y^2}', 'root(90-y^2, y)'],
    ['\\sqrt2', 'sqrt(2)'], ['2\\left(x+1\\right)', '2*(x+1)'], ['a\\cdot b', 'a*b'], ['\\left|x\\right|', 'abs(x)'],
  ])('LaTeX %s', (a, b) => expect(text(parseExpr(a, true))).toBe(b));
  it('LaTeX туда и обратно', () => {
    for (const s of ['x^y+y^2', '(a+b)/(c-d)', 'root(90-y^2, y)*(z+5)', '-(a+b)^2*3', '2*(-3)', '(1/2)^n', '2*3*x', 'x*2^3'])
      expect(text(parseExpr(latex(parseExpr(s)), true))).toBe(text(parseExpr(s)));
  });
  it.each([
    ['', 'Введите'], ['x=1=2', 'только один'], ['x+=2', 'не хватает'], ['(x+1=2', '«)»'], ['x)=2', '«)»'],
    ['sin(x)=1', 'sin'], ['x_1=2', 'Индексы'], ['x>2', 'неравенств'], ['x=', 'обрывается'], ['x=2*', 'обрывается'],
  ])('ошибка в уравнении «%s»', (s, m) => expect(err(s)).toContain(m));
});

describe('основной пример', () => {
  const r = run(...MAIN);
  it('даёт ожидаемую цепочку', () => {
    expect(r.error).toBeUndefined();
    expect(trace(r)).toEqual([
      'x^y+y^2=90', 'x^y=90-y^2', 'x=root(90-y^2, y)',
      'x*(z+5)=root(90-y^2, y)*(z+5)', 'x*(z+5)-root(90-y^2, y)*(z+5)=0', '(x-root(90-y^2, y))*(z+5)=0',
      'z+5=0/(x-root(90-y^2, y))', 'z+5=0', 'z=-5',
    ]);
  });
  it('y² и показатель y сохраняют id при переезде', () => {
    const L = r.steps[0].eqs[0].left as Extract<Node, { t: 'sum' }>;
    const xy = L.terms[0].node as Extract<Node, { t: 'pow' }>, y2 = L.terms[1].node;
    const rt = r.steps[2].eqs[0].right as Extract<Node, { t: 'root' }>;
    expect(rt.index.id).toBe(xy.exp.id);
    expect(allIds(rt.arg)).toEqual(expect.arrayContaining(allIds(y2)));
    expect(r.steps[2].eqs[0].left.id).toBe(xy.base.id);
    expect(r.steps[1].moved).toContain(`${y2.id}.s`);
  });
  it('предупреждает про x − ʸ√… = 0', () => {
    expect(r.steps.flatMap((s) => s.notes).join(' ')).toContain('любое $z$');
  });
  it('относительно y — понятный отказ', () => expect(err(MAIN[0], 'Solve(y)')).toContain('и в показателе степени, и вне его'));
});

describe('Solve', () => {
  it.each([
    ['2x+3=x+7', 'x=4'], ['3-2x=7', 'x=-2'], ['-3x=2/3', 'x=-2/9'], ['0.5x+0.25=1', 'x=1.5'], ['7=x+3', 'x=4'], ['x/2+x/3=5', 'x=6'],
    ['2(x+3)=10', 'x=2'], ['a*x+b=c*x+d', 'x=(d-b)/(a-c)'], ['a/(x+1)=3', 'x=a/3-1'], ['(2/3)x=4', 'x=6'], ['a*x=b', 'x=b/a'],
    ['x^2=9', 'x=3 или x=-3'], ['x^2=12', 'x=±2*sqrt(3)'], ['x^2=0', 'x=0'], ['x^3=-8', 'x=-2'], ['x^-1=2', 'x=1/2'], ['x^(1/2)=3', 'x=9'],
    ['x^2-5x+6=0', 'x=3 или x=2'], ['x^2+x=1', 'x=(-1±sqrt(5))/2'], ['x^2-2x+1=0', 'x=1'], ['x^2=3x', 'x=0 или x=3'], ['x(x^2+1)=0', 'x=0'],
    ['(x+1)^2=x^2+5', 'x=2'], ['(x-1)(x+2)=0', 'x=1 или x=-2'], ['(x+1)^2=4', 'x=1 или x=-3'], ['6-x-x^2=0', 'x=2 или x=-3'],
    ['sqrt(x)=3', 'x=9'], ['sqrt(x)=x-2', 'x=4'], ['sqrt(x+1)+x=5', 'x=3'], ['|x-1|=3', 'x=4 или x=-2'], ['root(x,3)=-2', 'x=-8'],
    ['1/x+1/(x+2)=4/3', 'x=1 или x=-3/2'],
  ])('%s → %s', (a, b) => expect(last(a, 'Solve(x)')).toBe(b));

  it.each([
    ['x^2=-4', 'действительных решений нет'], ['sqrt(x)=-2', 'не бывает отрицательным'], ['|x|=-1', 'Модуль'], ['x^2+x+1=0', 'отрицательное число'],
    ['(x^2-1)/(x-1)=2', 'посторонний'], ['x=x+1', 'Решений нет'], ['2(x+1)=2x+2', 'любое'], ['2^x=8', 'логарифм'], ['x^3+x=3', 'степени 3'],
    ['5/x=0', 'числитель'], ['x/(1-1)=2', 'Деление на ноль'], ['y=2', 'нет переменной'], ['x+0^0=1', 'Ноль нельзя'], ['x*0=0', 'любое'],
  ])('%s → сообщение «%s»', (a, m) => expect(err(a, 'Solve(x)')).toContain(m));
});

describe('действия', () => {
  it.each([
    ['x/2+3=5', 'mul(2) >> sub(6)', 'x=4'], ['x-3=4', 'add(3)', 'x=7'], ['2x+4=6', 'div(2) >> sub(2)', 'x=1'], ['sqrt(x)=3', 'pow(2)', 'x=9'],
    ['x^3=8', 'root(3)', 'x=2'], ['x^2=9', 'root(2)', 'abs(x)=3'], ['a=b', 'swap', 'b=a'], ['a=b', 'SWAP() >> Add( 1 )', 'b+1=a+1'],
    ['x+3=7', 'sub(3).left()', 'x=7'], ['x+3=7', 'sub(3).right', 'x+3=4'], ['x^2=9', 'Solve(x) >> add(1)', 'x+1=4 или x+1=-2'],
    ['x=y', 'pow(-1)', '1/x=1/y'], ['x*y=2y', 'div(y)', 'x=2'], ['x=a', 'mul(1/a)', 'x/a=1'], ['x^3/y^3=a', 'root(3)', 'x/y=root(a, 3)'], ['x^2*y^2=a', 'root(2)', 'abs(x)*abs(y)=sqrt(a)'],
  ])('%s [%s] → %s', (a, s, b) => expect(last(a, s)).toBe(b));

  it('предупреждает об одностороннем действии', () => {
    const n = run('x+3=7', 'sub(3).left()').steps[1].notes.join(' ');
    expect(n).toContain('только к левой части');
    expect(run('x+3=7', 'sub(3)').steps[1].notes.join(' ')).not.toContain('Внимание');
  });
  it('предупреждает о делении на выражение', () => expect(run('x*y=2y', 'div(y)').steps[1].notes.join(' ')).toContain('y \\ne 0'));

  it.each([
    ['foo(2)', 'Нет команды'], ['add', 'значение в скобках'], ['add()', 'значение в скобках'], ['add(2', 'не закрыта'], ['Solve(x+1)', 'одну переменную'],
    ['Solve(x).left()', 'не нужен'], ['add(1) >>', 'Пустая команда'], ['add(1) sub(2)', '>>'], ['div(0)', 'На ноль'], ['div(2-2)', 'На ноль'],
    ['mul(0)', 'на ноль нельзя'], ['pow(0)', 'Нулевая'], ['root(0)', 'нулевой'], ['root(-2)', 'натуральным'], ['swap(1)', 'swap'], ['add(2+)', 'внутри скобок'],
  ])('ошибка «%s»', (s, m) => expect(err('x+1=2', s)).toContain(m));
  it('чётный корень из отрицательного', () => expect(err('x=-4', 'root(2)')).toContain('отрицательного'));
  it('сообщает номер команды и сохраняет сделанные шаги', () => {
    const r = run('x+1=2', 'sub(1) >> div(0)');
    expect(r.error?.action).toBe(1);
    expect(stateText(r.steps.at(-1)!.eqs)).toBe('x=1');
  });
});

describe('инварианты', () => {
  const CASES: [string, string][] = [
    [...MAIN], ['x^2-5x+6=0', 'Solve(x)'], ['(x+1)^3=x^3+7', 'Solve(x)'], ['a*x^2+b*x+c=0', 'Solve(x)'], ['x/2+3=5', 'mul(2) >> pow(2) >> Solve(x)'],
    ['sqrt(x+1)+x=5', 'Solve(x)'], ['1/x+1/(x+2)=4/3', 'Solve(x)'], ['a*x+b=c*x+d', 'Solve(x) >> Solve(b) >> Solve(d)'], ['x^2=9', 'root(2) >> Solve(x) >> mul(x+1)'],
    ['root(8x, 3)=y/(2/3)', 'Solve(y) >> Solve(x)'], ['x^2=a', 'Solve(x) >> Solve(a)'],
  ];
  const base = (id: string) => id.split('.')[0];
  it.each(CASES)('id уникальны, связи ведут к настоящим символам: %s', (a, s) => {
    const { steps } = run(a, s);
    const idsOf = (eqs: Eq[]) => eqs.flatMap((e) => [e.id, ...allIds(e.left), ...allIds(e.right)]);
    steps.forEach((st, i) => {
      const ids = idsOf(st.eqs);
      expect(new Set(ids).size, stateText(st.eqs)).toBe(ids.length);
      if (!i) return;
      const prev = new Set(idsOf(steps[i - 1].eqs));
      for (const l of st.links) expect(prev.has(base(l.from)) || ids.includes(base(l.to)), `${st.text}: ${l.from}→${l.to}`).toBe(true);
    });
  });
  // значение, найденное в конце, должно удовлетворять всем предыдущим шагам
  it.each([
    ['x^y+y^2=90', 'Solve(x)', 'x', { y: 3 }], ['a*x+b=c*x+d', 'Solve(x)', 'x', { a: 5, b: 1, c: 2, d: 9 }], ['y^2+x*y=90', 'Solve(y)', 'y', { x: 2 }],
    ['a*x^2+b*x+c=0', 'Solve(x)', 'x', { a: 2, b: 7, c: 3 }], ['a/(x+1)=b/x', 'Solve(x)', 'x', { a: 5, b: 2 }], ['sqrt(a*x+1)=b', 'Solve(x)', 'x', { a: 3, b: 4 }],
    ['(x/a+b)^3=c', 'Solve(x)', 'x', { a: 3, b: 4, c: 5 }],
  ] as [string, string, string, Record<string, number>][])('подстановка: %s', (a, s, v, env) => {
    const r = run(a, s);
    expect(r.error).toBeUndefined();
    const f = r.steps.at(-1)!.eqs[0];
    expect(text(f.left)).toBe(v);
    const all = { ...env, [v]: evalNum(f.right, env) };
    const e0 = r.steps[0].eqs[0];
    expect(evalNum(e0.left, all)).toBeCloseTo(evalNum(e0.right, all), 8);
  });
  it('случайные линейные и квадратные уравнения решаются верно', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 300; i++) {
      const [p, q, k] = [rnd(19) - 9, rnd(19) - 9, rnd(5) + 1];
      const r = last(`${k}(x-(${p}))(x-(${q}))=0`, 'Solve(x)');
      expect(new Set(r.split(' или '))).toEqual(new Set([`x=${p}`, `x=${q}`]));
      const r2 = last(`x^2-(${p + q})x+(${p * q})=0`, 'Solve(x)');
      expect(new Set(r2.split(' или '))).toEqual(new Set([`x=${p}`, `x=${q}`]));
      const l = last(`${k}x+(${p})=${k + 3}x-(${q})`, 'Solve(x)');
      const val = parseEquation(l);
      expect(evalNum(val.right, {})).toBeCloseTo((p + q) / 3, 9);
    }
  });
});

describe('автоматическое решение', () => {
  const end = (s: string, v?: string) => {
    const r = auto(s, v);
    return r.error ? `! ${r.error.message}` : stateText(r.steps.at(-1)!.eqs);
  };
  it.each([
    ['2+3*4', '14'], ['2+3*4=', '14'], ['(2+3)*4', '20'], ['2+3*4^2', '50'], ['10-4-3', '3'], ['3-10', '-7'], ['100:5:2', '10'],
    ['1/2+1/3', '5/6'], ['(1/2+1/3)*6', '5'], ['2/3*3/4', '1/2'], ['1/2:1/4', '2'], ['0,5+0,25', '0.75'], ['sqrt(16)+2^3', '12'],
    ['sqrt(12)', '2*sqrt(3)'], ['1/4-1/2', '-1/4'], ['-3*4+2', '-10'], ['2x+3x-x', '4*x'], ['2(x+3)-x', 'x+6'],
    ['2x+3=x+7', 'x=4'], ['3(x-2)=2x+5', 'x=11'], ['x^2-5x+6=0', 'x=3 или x=2'],
  ])('%s → %s', (a, b) => expect(end(a)).toBe(b));
  it('порядок действий школьный', () => {
    expect(auto('2+3*4^2').steps.map((s) => stateText(s.eqs))).toEqual(['2+3*4^2', '2+3*16', '2+48', '50']);
  });
  it('выбирает и меняет переменную', () => {
    expect(auto('a*x=b').variable).toBe('x');
    expect(end('a*x=b', 'a')).toBe('a=b/x');
  });
  it.each([['1/0', 'ноль'], ['5/(2-2)', 'ноль'], ['', 'Введите']])('%s → %s', (a, m) => expect(end(a)).toContain(m));
});
