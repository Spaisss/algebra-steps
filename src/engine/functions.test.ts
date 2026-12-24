import { afterEach, describe, expect, it } from 'vitest';
import { setLang } from '../i18n';
import { analyze, at } from './analyze';
import { MathError } from './errors';
import { parseFunction, parseProblem } from './parse';
import { eqLatex, latex, stateText, text } from './print';
import { auto } from './run';

const study = (s: string) => analyze(parseFunction(s));
const xs = (t: { points: { x: number; kind: string }[] } | undefined) => t!.points.map((p) => `${p.kind} ${Number(p.x.toFixed(3))}`);
afterEach(() => setLang('ru'));

describe('производные', () => {
  it.each([
    ['x^3-3x', '3*x^2-3', '6*x'], ['5', '0', '0'], ['2x+1', '2', '0'], ['sin(x)', 'cos(x)', '-sin(x)'], ['0,5x^2-2', 'x', '1'],
  ])('%s', (s, d1, d2) => { const a = study(s); expect([text(a.d1!), text(a.d2!)]).toEqual([d1, d2]); });

  // сверяем символьный ответ с численным наклоном
  it.each(['x^4-5x^2+4', 'x*e^x', 'e^(-x^2)', '(x^2+1)/(x-1)', 'sqrt(x)', 'sqrt(x^2+1)', 'x*ln(x)', 'ln(x^2+1)', 'sin(2x)+x', 'tan(x)', 'cos(x)^2', '2^x', '1/x', '3/(x^2+1)',
    'x^2*e^(-x)', '(2x-3)^5', 'root(x,3)', 'abs(x-1)', 'x/2+x^3/6', 'sin(x)/x', 'e^sin(x)', 'x^(1/2)', 'pi*x^2', '(x-1)^2*(x+2)'])('численно: %s', (s) => {
    const a = study(s), f = at(a.f, a.v), h = 1e-4;
    expect(a.diff.error).toBeUndefined();
    for (const x of [0.37, 1.21, 2.6]) {
      expect(at(a.d1!, a.v)(x)).toBeCloseTo((f(x + h) - f(x - h)) / (2 * h), 3);
      expect(at(a.d2!, a.v)(x)).toBeCloseTo((f(x + h) - 2 * f(x) + f(x - h)) / (h * h), 2);
    }
  });
});

describe('исследование', () => {
  it('x^3-3x', () => {
    const a = study('x^3-3x');
    expect(xs(a.extrema)).toEqual(['max -1', 'min 1']);
    expect(xs(a.inflection)).toEqual(['inflection 0']);
    expect(a.zeros.points.map((p) => p.exact)).toEqual([true, true, true]);
  });
  it.each<[string, string[], string[]]>([
    ['x^3', ['saddle 0'], ['inflection 0']], ['x^4', ['min 0'], []], ['1/x', [], []], ['e^(-x^2)', ['max 0'], ['inflection -0.707', 'inflection 0.707']],
    ['x*e^x', ['min -1'], ['inflection -2']], ['x*ln(x)', ['min 0.368'], []], ['(x^2+1)/(x-1)', ['max -0.414', 'min 2.414'], []], ['x^4-5x^2+4', ['min -1.581', 'max 0', 'min 1.581'], ['inflection -0.913', 'inflection 0.913']],
  ])('%s', (s, e, w) => { const a = study(s); expect(xs(a.extrema)).toEqual(e); expect(xs(a.inflection)).toEqual(w); });
  it('tan: полюсы не считаются нулями', () => expect(study('tan(x)').zeros.points.every((p) => Math.abs(Math.sin(p.x)) < 1e-6)).toBe(true));
});

describe('ввод функции', () => {
  it.each(['f(x)=x^2', 'y=x^2', 'x^2'])('%s', (s) => expect(text(parseFunction(s))).toBe('x^2'));
  it.each(['sin(2x)', 'e^x', 'cos(x)^2', 'pi*x', 'x*ln(x)', '1/x'])('LaTeX туда и обратно: %s', (s) => {
    const n = parseFunction(s); expect(text(parseFunction(latex(n), true))).toBe(text(n));
  });
  it.each(['x+a', 'x=2=3', '', 'x+', 'log(x)'])('ошибка: %s', (s) => expect(() => parseFunction(s)).toThrow(MathError));
});

describe('решатель', () => {
  it('кубическое с рациональными корнями', () => expect(stateText(auto('x^3-6x^2+11x-6=0').steps.at(-1)!.eqs)).toMatch(/x=1.*x=2.*x=3|x=1.*x=3.*x=2/));
  it('приближённое значение', () => expect(auto('sqrt(50)').answer).toContain('\\approx 7.0711'));
  it('на английском нет русских букв', () => {
    setLang('en');
    for (const s of ['2+3*4^2', '2x+3=x+7', 'x^2-5x+6=0', 'sqrt(x)=x-2', 'x^3-6x^2+11x-6=0', '1/x=0', 'x^3+x=3', 'sin(x)=1', 'x=', 'a*x+b=c*x+d', '0.5+3/4', '|x|=3', 'x^2=-1'])
      expect(JSON.stringify(auto(s), (_, v) => (typeof v === 'bigint' ? String(v) : v))).not.toMatch(/[а-яё]/i);
    for (const s of ['x^3-3x', 'sin(x)', 'x^2*e^(-x)', 'sqrt(x)', '5', '|x|', 'ln(x)/x'])
      expect(JSON.stringify(study(s), (_, v) => (typeof v === 'bigint' ? String(v) : v))).not.toMatch(/[а-яё]/i);
  });
  it('eqLatex понимает пример из вкладки', () => expect(eqLatex(parseProblem('2+2=x'))).toContain('x'));
});
