import { tr } from '../i18n';
import { type Eq, type Node, type Term, asInt } from './ast';

export const GREEK = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa',
  'lambda', 'mu', 'nu', 'xi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Sigma', 'Phi', 'Psi', 'Omega'];

const digits = (n: bigint, s: number) => {
  if (!s) return String(n);
  const d = String(n).padStart(s + 1, '0');
  return `${d.slice(0, -s)}.${d.slice(-s)}`;
};

// ---------- LaTeX ----------
/** tag=true: каждый символ получает data-k с постоянным id — для анимации. */
export function latex(node: Node, tag = false): string {
  const w = (k: string, body: string) => (tag ? `\\htmlData{k=${k}}{${body}}` : body);
  // при разметке операторы нужно явно объявить бинарными, иначе KaTeX потеряет отступы
  const op = (kind: 'mathbin' | 'mathord', k: string, body: string) => (tag ? `\\${kind}{${w(k, body)}}` : `${body} `);
  const paren = (n: Node) => (tag ? `\\mathopen{}${w(`${n.id}.p`, `\\left(${go(n)}\\right)`)}\\mathclose{}` : `\\left(${go(n)}\\right)`);
  const wrapIf = (c: boolean, n: Node) => (c ? paren(n) : go(n));

  const term = (t: Term, i: number) => {
    const s = { '+': '+', '-': '-', '±': '\\pm', '∓': '\\mp' }[t.sign];
    const body = wrapIf(t.node.t === 'sum', t.node);
    if (i === 0) return t.sign === '+' ? body : op('mathord', `${t.node.id}.s`, s) + body;
    return op('mathbin', `${t.node.id}.s`, s) + body;
  };
  const go = (n: Node): string => {
    switch (n.t) {
      case 'num': return w(n.id, digits(n.n, n.s));
      case 'sym': return w(n.id, GREEK.includes(n.name) ? `\\${n.name} ` : n.name);
      case 'const': return w(n.id, n.name === 'e' ? 'e' : '\\pi ');
      case 'fn': return w(n.id, `\\${n.name}`) + paren(n.arg);
      case 'der': return w(n.id, `{\\left(${go(n.arg)}\\right)}'`);
      case 'sum': return n.terms.map(term).join('');
      case 'mul':
        return n.factors.map((f, i) => {
          const body = wrapIf(f.t === 'sum', f);
          return i && needsDot(n.factors[i - 1], f) ? op('mathbin', `${f.id}.d`, '\\cdot') + body : body;
        }).join('');
      case 'div': return w(n.id, `\\frac{${go(n.num)}}{${go(n.den)}}`);
      case 'pow': return `{${wrapIf(!['num', 'sym', 'abs', 'const'].includes(n.base.t), n.base)}}^{${go(n.exp)}}`;
      case 'root': return w(n.id, asInt(n.index) === 2 ? `\\sqrt{${go(n.arg)}}` : `\\sqrt[${go(n.index)}]{${go(n.arg)}}`);
      case 'abs': return w(n.id, `\\left|${go(n.arg)}\\right|`);
    }
  };
  return go(node);
}

function needsDot(a: Node, b: Node): boolean {
  const lead = b.t === 'pow' ? b.base : b;
  if (a.t === 'fn' || b.t === 'der' || (a.t === 'der' && b.t !== 'num')) return true;
  if (lead.t === 'num' || lead.t === 'div' || b.t === 'root' && a.t !== 'num') return true;
  if (b.t === 'pow' && !['sym', 'num', 'abs', 'const'].includes(b.base.t)) return a.t !== 'num';
  if (a.t === 'root' || a.t === 'div') return true;
  return b.t === 'sum' && a.t !== 'num' && a.t !== 'sum';
}

export function eqLatex(e: Eq, tag = false): string {
  const eq = tag ? `\\mathrel{\\htmlData{k=${e.id}}{=}}` : '=';
  if (e.bare) return latex(e.left, tag);
  return `${latex(e.left, tag)}${eq}${latex(e.right, tag)}`;
}
export function stateLatex(eqs: Eq[], tag = false): string {
  return eqs.map((e, i) => {
    const or = tag ? `\\htmlData{k=${e.id}.or}{\\text{${tr('или', 'or')}}}` : `\\text{${tr('или', 'or')}}`;
    return (i ? `\\quad ${or}\\quad ` : '') + eqLatex(e, tag);
  }).join('');
}

// ---------- обычный текст ----------
export function text(n: Node): string {
  const atom = (x: Node) => ['num', 'sym', 'root', 'abs', 'const', 'fn', 'der'].includes(x.t);
  const p = (c: boolean, x: Node) => (c ? `(${text(x)})` : text(x));
  switch (n.t) {
    case 'num': return digits(n.n, n.s);
    case 'sym': return n.name;
    case 'const': return n.name;
    case 'fn': return `${n.name}(${text(n.arg)})`;
    case 'der': return `(${text(n.arg)})'`;
    case 'sum': return n.terms.map((t, i) => (i || t.sign !== '+' ? t.sign : '') + p(t.node.t === 'sum', t.node)).join('');
    case 'mul': return n.factors.map((f, i) => p(f.t === 'sum' || (i > 0 && f.t === 'div'), f)).join('*');
    case 'div': return `${p(n.num.t === 'sum', n.num)}/${p(!atom(n.den) && n.den.t !== 'pow', n.den)}`;
    case 'pow': return `${p(!atom(n.base), n.base)}^${p(!atom(n.exp), n.exp)}`;
    case 'root': return asInt(n.index) === 2 ? `sqrt(${text(n.arg)})` : `root(${text(n.arg)}, ${text(n.index)})`;
    case 'abs': return `abs(${text(n.arg)})`;
  }
}
export const eqText = (e: Eq) => (e.bare ? text(e.left) : `${text(e.left)}=${text(e.right)}`);
export const stateText = (eqs: Eq[]) => eqs.map(eqText).join(tr(' или ', ' or '));
