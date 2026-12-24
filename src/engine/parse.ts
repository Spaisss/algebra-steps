import { tr } from '../i18n';
import { type Eq, type FnName, type Node, type Term, abs, constant, div, fn, fresh, minus, mul, neg, num, plus, pow, root, sum, sym, symbols, tidy } from './ast';
import { MathError } from './errors';
import { GREEK } from './print';

/** Токен: число, имя, команда LaTeX (`\frac`) или одиночный знак. */
interface Tok { k: 'num' | 'name' | 'cmd' | 'op' | 'end'; v: string }

const SKIP = new Set(['\\left', '\\right', '\\mleft', '\\mright', '\\,', '\\;', '\\:', '\\!', '\\ ', '\\quad', '\\displaystyle',
  '\\bigl', '\\bigr', '\\Bigl', '\\Bigr']);
const CMD_OP: Record<string, string> = { '\\cdot': '*', '\\times': '*', '\\ast': '*', '\\div': ':', '\\lbrace': '{', '\\rbrace': '}',
  '\\lvert': '|', '\\rvert': '|', '\\vert': '|', '\\pm': '±' };
const FUNCS = ['sqrt', 'root', 'cbrt', 'abs'];
const UNSUPPORTED = ['arcsin', 'arccos', 'arctan', 'sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lg', 'exp', 'lim', 'int'];
/** Функции вкладки «Функции»; в уравнениях их правила не решают. */
const CURVES: Record<string, FnName | 'exp'> = { sin: 'sin', cos: 'cos', tan: 'tan', tg: 'tan', ln: 'ln', exp: 'exp' };
const STOP = ['=', ')', '}', ']', ',', '|'];

function lex(src: string, curves = false): Tok[] {
  const out: Tok[] = [];
  const s = src.replace(/−|–/g, '-').replace(/[·×∙]/g, '*').replace(/÷/g, ':').replace(/\{,\}/g, '.').replace(/\*\*/g, '^')
    .replace(/²/g, '^2').replace(/³/g, '^3');
  const re = /\s+|\d+(?:\.\d+)?|\.\d+|\\[a-zA-Z]+|\\.|[a-zA-Z]+|√|π|./gsu;
  for (const [m] of s.matchAll(re)) {
    if (/^\s/.test(m) || SKIP.has(m)) continue;
    if (/^[\d.]*\d$/.test(m)) out.push({ k: 'num', v: m });
    else if (m[0] === '\\') {
      const name = m.slice(1);
      if (curves && CURVES[name]) out.push({ k: 'name', v: name });
      else if (curves && name === 'pi') out.push({ k: 'name', v: 'pi' });
      else if (CMD_OP[m]) out.push({ k: 'op', v: CMD_OP[m] });
      else if (m === '\\placeholder') throw new MathError(tr('В формуле осталось пустое место — заполните его.', 'There is an empty box in the formula, please fill it in.'));
      else if (['\\frac', '\\dfrac', '\\tfrac', '\\sqrt'].includes(m)) out.push({ k: 'cmd', v: m });
      else if (GREEK.includes(name)) out.push({ k: 'name', v: name });
      else if (m === '\\exponentialE') out.push({ k: 'name', v: 'e' });
      else if (m === '\\imaginaryI') out.push({ k: 'name', v: 'i' });
      else if (UNSUPPORTED.includes(name)) throw new MathError(tr(`Функция ${name} пока не поддерживается в уравнениях. Её график и производную можно посмотреть на вкладке «Функции».`, `The function ${name} is not supported in equations. See the Functions tab for its graph and derivative.`));
      else throw new MathError(tr(`Не понимаю запись «${m}».`, `I do not understand “${m}”.`));
    } else if (/^[a-zA-Z]/.test(m)) {
      if (curves) {
        // «xsin» → x · sin
        for (const [w] of m.matchAll(/sqrt|root|cbrt|abs|sin|cos|tan|tg|ln|exp|pi|log|lg|./g)) {
          if (w === 'log' || w === 'lg') throw new MathError(tr('Логарифм записывайте как ln(x).', 'Please write logarithms as ln(x).'));
          out.push({ k: 'name', v: w });
        }
      } else if (FUNCS.includes(m) || GREEK.includes(m)) out.push({ k: 'name', v: m });
      else if (UNSUPPORTED.includes(m)) throw new MathError(tr(`Функция ${m} пока не поддерживается в уравнениях. Её график и производную можно посмотреть на вкладке «Функции».`, `The function ${m} is not supported in equations. See the Functions tab for its graph and derivative.`));
      else for (const c of m) out.push({ k: 'name', v: c });
    } else if (m === 'π') out.push({ k: 'name', v: 'pi' });
    else if (m === '√') out.push({ k: 'name', v: 'sqrt' });
    else if (m === '_') throw new MathError(tr('Индексы у переменных (например x_1) не поддерживаются — возьмите другую букву.', 'Subscripts such as x_1 are not supported, please use another letter.'));
    else if (/[<>≤≥≠]/.test(m)) throw new MathError(tr('Поддерживаются только равенства со знаком =, без неравенств.', 'Only equations with = are supported, not inequalities.'));
    else if (/^[-+*/:^=(){}[\],|]$/.test(m)) out.push({ k: 'op', v: m });
    else throw new MathError(tr(`Непонятный символ «${m}».`, `Unknown symbol “${m}”.`));
  }
  out.push({ k: 'end', v: '' });
  return out;
}

class Parser {
  private i = 0;
  private absDepth = 0;
  constructor(private t: Tok[], private tex: boolean, private curves = false) {}
  get cur() { return this.t[this.i]; }
  is(v: string) { return this.cur.k === 'op' && this.cur.v === v; }
  eat(v: string) { if (!this.is(v)) return false; this.i++; return true; }
  need(v: string) {
    if (!this.eat(v)) throw new MathError(this.cur.k === 'end' ? tr(`Не хватает «${v}» в конце.`, `Missing “${v}” at the end.`) : tr(`Ожидалось «${v}», а стоит «${this.cur.v}».`, `Expected “${v}” but found “${this.cur.v}”.`));
  }

  expr(): Node {
    const terms: Term[] = [];
    let sign = this.eat('-') ? minus : (this.eat('+'), plus);
    for (;;) {
      terms.push(sign(this.product()));
      if (this.eat('+')) sign = plus;
      else if (this.eat('-')) sign = minus;
      else break;
    }
    return terms.length === 1 && terms[0].sign === '+' ? terms[0].node : sum(terms);
  }

  product(): Node {
    let left = this.unary();
    for (;;) {
      if (this.eat('*')) left = mul([left, this.unary()]);
      else if (this.eat('/')) left = div(left, this.unary());
      // «:» — деление всего, что слева, на целую дробь справа: 1/2 : 1/4
      else if (this.eat(':')) { let d = this.unary(); while (this.eat('/')) d = div(d, this.unary()); left = div(left, d); }
      else if (this.startsFactor()) left = mul([left, this.power()]);
      else return left;
    }
  }
  startsFactor() {
    const c = this.cur;
    return c.k === 'num' || c.k === 'name' || c.k === 'cmd' || this.is('(') || this.is('{') || (this.is('|') && !this.absDepth);
  }
  unary(): Node {
    if (this.eat('-')) return neg(this.unary());
    if (this.eat('+')) return this.unary();
    return this.power();
  }
  power(): Node {
    const base = this.atom();
    if (!this.eat('^')) return base;
    return pow(base, this.tex ? this.texArg() : this.unary());
  }
  /** Аргумент команды LaTeX: {…} или ровно один символ (\frac12, x^23 → x²·3). */
  texArg(): Node {
    if (this.eat('{')) { const e = this.expr(); this.need('}'); return e; }
    const c = this.cur;
    if (c.k === 'num' && c.v.length > 1) {
      this.t[this.i] = { k: 'num', v: c.v.slice(1) };
      return this.number(c.v[0]);
    }
    return this.atom();
  }
  number(v: string): Node {
    const [a, b = ''] = v.split('.');
    return { t: 'num', id: fresh(), n: BigInt(a + b || '0'), s: b.length };
  }
  atom(): Node {
    const c = this.cur;
    if (c.k === 'end') throw new MathError(tr('Выражение обрывается: после последнего знака ничего нет.', 'The expression ends too early: nothing follows the last sign.'));
    this.i++;
    if (c.k === 'num') return this.number(c.v);
    if (c.k === 'cmd') {
      if (c.v !== '\\sqrt') { const a = this.texArg(); return div(a, this.texArg()); }
      let idx: Node = num(2);
      if (this.eat('[')) { idx = this.expr(); this.need(']'); }
      return root(idx, this.texArg());
    }
    if (c.k === 'name') {
      if (this.curves && CURVES[c.v]) return this.curve(CURVES[c.v]);
      if (c.v === 'pi') return constant('pi');
      if (this.curves && c.v === 'e') return constant('e');
      if (!FUNCS.includes(c.v)) return sym(c.v);
      this.need('(');
      const a = this.expr();
      if (c.v === 'root') {
        if (!this.eat(',')) throw new MathError(tr('У root два аргумента: root(выражение, степень), например root(x, 3).', 'root takes two arguments: root(expression, index), e.g. root(x, 3).'));
        const k = this.expr(); this.need(')');
        return root(k, a);
      }
      this.need(')');
      return c.v === 'abs' ? abs(a) : root(num(c.v === 'cbrt' ? 3 : 2), a);
    }
    if (c.v === '(' || c.v === '{') {
      const outer = this.absDepth; this.absDepth = 0;
      const e = this.expr();
      this.need(c.v === '(' ? ')' : '}');
      this.absDepth = outer;
      return e;
    }
    if (c.v === '|') {
      this.absDepth++;
      const e = this.expr(); this.need('|');
      this.absDepth--;
      return abs(e);
    }
    this.i--;
    if (STOP.includes(c.v)) throw new MathError(tr(`Перед «${c.v}» не хватает числа или переменной.`, `A number or variable is missing before “${c.v}”.`));
    throw new MathError(tr(`Знак «${c.v}» стоит не на месте.`, `The sign “${c.v}” is in the wrong place.`));
  }
  /** sin(x), sin x, sin 2x, sin^2(x) */
  private curve(name: FnName | 'exp'): Node {
    const p = this.eat('^') ? (this.tex ? this.texArg() : this.atom()) : null;
    let a: Node;
    if (this.is('(')) a = this.atom();
    else {
      a = this.power();
      while (this.cur.k === 'name' && !CURVES[this.cur.v]) a = mul([a, this.power()]);
    }
    const f = name === 'exp' ? pow(constant('e'), a) : fn(name, a);
    return p ? pow(f, p) : f;
  }
  end() {
    if (this.cur.k === 'end') return;
    if (this.is('=')) throw new MathError(tr('Знак = должен быть только один.', 'There must be only one = sign.'));
    if (this.is(')')) throw new MathError(tr('Лишняя закрывающая скобка «)».', 'There is an extra closing bracket “)”.'));
    throw new MathError(tr(`Лишний символ «${this.cur.v}».`, `Unexpected symbol “${this.cur.v}”.`));
  }
  equation(): Eq {
    const left = this.expr();
    if (this.cur.k === 'end') throw new MathError(tr('Нужно уравнение: добавьте знак = и правую часть.', 'An equation is needed: add = and a right side.'));
    this.need('=');
    const right = this.expr();
    this.end();
    return { id: fresh(), left: tidy(left), right: tidy(right) };
  }
}

/** Задача для автоматического решения: уравнение или пример («2+3*4», «2+3*4=»). */
export function parseProblem(src: string, tex = isTex(src)): Eq {
  // десятичная запятая; внутри root(a, b) запятая разделяет аргументы
  let s = (src.includes('root') ? src : src.replace(/(\d),(\d)/g, '$1.$2')).trim();
  if (!s) throw new MathError(tr('Введите пример или уравнение, например 2+3*4 или 2x+3=7.', 'Enter a problem or an equation, e.g. 2+3*4 or 2x+3=7.'));
  s = s.replace(/=\s*\??$/, '');
  if (s.includes('=')) return parseEquation(s, tex);
  return { id: fresh(), left: parseExpr(s, tex), right: num(0), bare: true };
}
const isTex = (s: string) => s.includes('\\') || s.includes('{');
export function parseEquation(src: string, tex = isTex(src)): Eq {
  if (!src.trim()) throw new MathError(tr('Введите уравнение, например x^y+y^2=90.', 'Enter an equation, e.g. x^y+y^2=90.'));
  return new Parser(lex(src), tex).equation();
}
export function parseExpr(src: string, tex = isTex(src)): Node {
  const p = new Parser(lex(src), tex);
  const e = p.expr();
  p.end();
  return tidy(e);
}

/** Функция одной переменной: «x^3-3x», «f(x)=x^3-3x» или «y=x^3-3x». */
export function parseFunction(src: string, tex = isTex(src)): Node {
  const s = src.replace(/(\d),(\d)/g, '$1.$2').replace(/^\s*([a-zA-Z]\s*(\\left)?\s*\(\s*[a-zA-Z]\s*(\\right)?\s*\)|y)\s*=/, '').trim();
  if (!s) throw new MathError(tr('Введите функцию, например x^3-3x.', 'Enter a function, e.g. x^3-3x.'));
  if (s.includes('=')) throw new MathError(tr('Здесь нужна функция, а не уравнение: например x^3-3x.', 'This needs a function, not an equation: e.g. x^3-3x.'));
  const p = new Parser(lex(s, true), tex, true);
  const e = p.expr();
  p.end();
  const vars = [...symbols(e)];
  if (vars.length > 1) throw new MathError(tr(`У функции должна быть одна переменная, а здесь их ${vars.length}: ${vars.join(', ')}. Вместо букв подставьте числа.`, `A function needs a single variable, but there are ${vars.length}: ${vars.join(', ')}. Replace the letters with numbers.`));
  return tidy(e);
}
