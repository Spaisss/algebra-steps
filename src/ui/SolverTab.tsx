import { useMemo, useState } from 'react';
import { symbols } from '../engine/ast';
import { MathError } from '../engine/errors';
import { parseProblem } from '../engine/parse';
import { eqLatex, eqText } from '../engine/print';
import { auto, run } from '../engine/run';
import { type Lang, tr } from '../i18n';
import { MathInput } from './MathInput';
import { RichText } from './RichText';
import { Viewer } from './Viewer';

export interface SolverState { tex: string; actions: string; own: boolean; variable?: string }
type Mode = 'calc' | 'eq';
const EXAMPLES: Record<Mode, string[]> = {
  calc: ['2+2', '2+3*4^2', '(1/2+1/3)*6', '0.5+3/4', 'sqrt(50)', '2(x+3)-x'],
  eq: ['2x+3=x+7', '3(x-2)=2x+5', 'x^2-5x+6=0', 'sqrt(x)=x-2', 'x^3-6x^2+11x-6=0', 'a*x+b=c*x+d', 'x^y+y^2=90'],
};
const CHAINS: [string, string][] = [
  ['x/2+3=5', 'mul(2) >> sub(6)'],
  ['x^y+y^2=90', 'Solve(x) >> mul(z+5) >> Solve(z)'],
];

export function SolverTab({ mode, state, onState, lang }: { mode: Mode; state: SolverState; onState: (s: SolverState) => void; lang: Lang }) {
  const { tex, actions, own, variable } = state;
  const [ran, setRan] = useState(state);
  const set = (p: Partial<SolverState>) => onState({ ...state, ...p });
  const go = (p: Partial<SolverState> = {}) => { const s = { ...state, ...p }; onState(s); setRan({ ...s }); };

  const res = useMemo(() => (ran.own && ran.actions.trim() ? run(ran.tex, ran.actions) : auto(ran.tex, ran.variable)), [ran, lang]);
  const plain = useMemo(() => {
    try { const e = parseProblem(tex, true); return { text: eqText(e), ok: true, vars: e.bare ? [] : [...symbols(e.right, symbols(e.left))] }; }
    catch (e) { if (e instanceof MathError) return { text: e.message, ok: false, vars: [] }; throw e; }
  }, [tex, lang]);
  const chosen = variable && plain.vars.includes(variable) ? variable : ['x', 'y', 'z', 't'].find((c) => plain.vars.includes(c)) ?? plain.vars[0];
  const custom = own && !!actions.trim();

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); go(); }}>
        <div className="field">
          <span id="expr-label" className="label">{mode === 'calc' ? tr('Пример', 'Problem') : tr('Уравнение', 'Equation')}</span>
          <div className="row">
            <MathInput value={tex} onChange={(t) => set({ tex: t })} onEnter={(t) => go({ tex: t })} labelledBy="expr-label" />
            <button className="run" type="submit">{tr('Решить', 'Solve')}</button>
          </div>
          <output className={plain.ok ? 'plain' : 'plain bad'}>{plain.ok ? plain.text : <RichText>{plain.text}</RichText>}</output>
        </div>

        {mode === 'eq' && plain.vars.length > 0 && !custom && (
          <div className="vars" role="group" aria-label={tr('Что найти', 'Solve for')}>
            <span>{tr('Что найти:', 'Solve for:')}</span>
            {plain.vars.map((v) => <button type="button" key={v} aria-pressed={v === chosen} onClick={() => go({ variable: v })}>{v}</button>)}
          </div>
        )}

        <ul className="examples" aria-label={tr('Примеры', 'Examples')}>
          {EXAMPLES[mode].map((e) => <li key={e}><button type="button" onClick={() => go({ tex: eqLatex(parseProblem(e)), own: false, variable: undefined })}>{e}</button></li>)}
        </ul>

        {mode === 'eq' && (
          <details open={own} onToggle={(e) => { const open = e.currentTarget.open; if (open !== own) set({ own: open }); }}>
            <summary>{tr('Решать своими действиями', 'Use my own actions')}</summary>
            <p>{tr('Обычно это не нужно: сайт решает сам. Но здесь можно самому сказать, что сделать с уравнением, и увидеть, что получится. Например, «умножить обе части на 2, потом вычесть 6».',
              'You usually do not need this: the site solves on its own. Here you can say what to do with the equation and see what happens, e.g. “multiply both sides by 2, then subtract 6”.')}</p>
            <label className="label" htmlFor="actions">Actions</label>
            <input id="actions" value={actions} onChange={(e) => set({ actions: e.target.value })} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" placeholder="mul(2) >> sub(6)" />
            <ul className="cmds">
              <li><code>add(5)</code> <code>sub(5)</code> {tr('прибавить, вычесть', 'add, subtract')}</li>
              <li><code>mul(2)</code> <code>div(2)</code> {tr('умножить, разделить', 'multiply, divide')}</li>
              <li><code>pow(2)</code> <code>root(2)</code> {tr('степень, корень', 'power, root')}</li>
              <li><code>Solve(x)</code> {tr('найти переменную', 'solve for a variable')}</li>
              <li><code>swap</code> {tr('поменять части местами', 'swap the sides')}</li>
              <li><code>add(3).left()</code> {tr('только слева', 'left side only')}</li>
            </ul>
            <ul className="examples">
              {CHAINS.map(([e, a]) => <li key={a}><button type="button" onClick={() => go({ tex: eqLatex(parseProblem(e)), actions: a, own: true })}><b>{e}</b> <span>{a}</span></button></li>)}
            </ul>
          </details>
        )}
      </form>
      <Viewer res={res} stale={ran.tex !== tex || (custom ? ran.actions !== actions || !ran.own : ran.own && !!ran.actions.trim())} />
    </>
  );
}
