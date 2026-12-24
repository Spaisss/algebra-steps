import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { type Analysis, type Point, analyze, at } from '../engine/analyze';
import { type Node, symbols } from '../engine/ast';
import { MathError } from '../engine/errors';
import { parseFunction } from '../engine/parse';
import { latex } from '../engine/print';
import { type Lang, tr } from '../i18n';
import { type Curve, Graph, type Mark, type View, round } from './Graph';
import { MathInput } from './MathInput';
import { RichText } from './RichText';
import { IconButton, Viewer } from './Viewer';

export interface FunctionsState { list: { id: number; tex: string; on: boolean }[]; active: number }
const NAMES = ['f', 'g', 'h', 'p'];
const COLORS = ['#1d4ed8', '#9333ea', '#b7791f', '#be185d'];
const D1 = '#d9480f', D2 = '#0f8a5f';
const EXAMPLES = ['x^3-3x', 'x^4-5x^2+4', 'x^2-4x+3', 'sin(x)', 'x*e^x', 'e^(-x^2)', '1/x', 'x*ln(x)'];
type TopicId = 'diff' | 'zeros' | 'extrema' | 'inflection';

export function FunctionsTab({ state, onState, lang }: { state: FunctionsState; onState: (s: FunctionsState) => void; lang: Lang }) {
  const { list } = state;
  const activeIdx = Math.max(0, list.findIndex((f) => f.id === state.active));
  const name = NAMES[activeIdx], color = COLORS[activeIdx];

  const parsed = useMemo(() => list.map((f): { node?: Node; error?: string } => {
    try { return { node: parseFunction(f.tex, true) }; }
    catch (e) { if (e instanceof MathError) return { error: e.message }; throw e; }
  }), [list.map((f) => f.tex).join('\n'), lang]);
  // пока в поле недописанная формула, показываем последнюю верную
  const lastTex = useRef('');
  if (parsed[activeIdx].node) lastTex.current = list[activeIdx].tex;
  const tex = useDeferredValue(parsed[activeIdx].node ? list[activeIdx].tex : lastTex.current);
  const a = useMemo<Analysis | null>(() => { try { return tex ? analyze(parseFunction(tex, true)) : null; } catch (e) { if (e instanceof MathError) return null; throw e; } }, [tex, lang]);

  const [layers, setLayers] = useState({ d1: true, d2: false, tangent: true, points: true });
  const [topic, setTopic] = useState<TopicId>('diff');
  const [x0, setX0] = useState(-1.5);
  const [tracing, setTracing] = useState(false);
  const [view, setView] = useState<View>({ x0: -6, x1: 6, y0: -5, y1: 5 });

  const all = useMemo(() => (a ? [...a.zeros.points, ...(a.extrema?.points ?? []), ...(a.inflection?.points ?? [])] : []), [a]);
  const fit = useCallback(() => { if (a) setView(fitView(a, all)); }, [a, all]);
  useEffect(() => { fit(); setTracing(false); }, [tex]);

  // касательная едет слева направо, а за ней рисуется f′
  useEffect(() => {
    if (!tracing) return;
    const span = view.x1 - view.x0;
    let raf = 0, t = performance.now();
    let x = view.x0;
    const step = (now: number) => {
      x += (Math.min(64, now - t) / 9000) * span; t = now;
      if (x >= view.x1) { setTracing(false); setX0((view.x0 + view.x1) / 2 + span * 0.15); return; }
      setX0(x); raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [tracing]);

  const fns = useMemo(() => a && { f: at(a.f, a.v), d1: a.d1 && at(a.d1, a.v), d2: a.d2 && at(a.d2, a.v) }, [a]);
  const curves = useMemo<Curve[]>(() => {
    const out: Curve[] = [];
    list.forEach((f, i) => {
      if (!f.on) return;
      if (i === activeIdx) { if (fns) out.push({ id: `f${f.id}`, label: NAMES[i], color: COLORS[i], fn: fns.f }); return; }
      const n = parsed[i].node;
      if (n) out.push({ id: `f${f.id}`, label: NAMES[i], color: COLORS[i], fn: at(n, [...symbols(n)][0] ?? 'x') });
    });
    if (fns?.d1 && layers.d1) out.push({ id: 'd1', label: `${name}′`, color: D1, fn: fns.d1, until: tracing ? x0 : undefined });
    if (fns?.d2 && layers.d2) out.push({ id: 'd2', label: `${name}″`, color: D2, fn: fns.d2, dash: true });
    return out;
  }, [list, parsed, fns, layers, activeIdx, tracing, tracing ? x0 : 0]);

  const kinds: Record<Point['kind'], { short: string; long: string }> = {
    zero: { short: tr('нуль', 'zero'), long: tr('Нуль функции', 'Zero') },
    max: { short: tr('макс.', 'max'), long: tr('Максимум', 'Maximum') },
    min: { short: tr('мин.', 'min'), long: tr('Минимум', 'Minimum') },
    saddle: { short: tr('седло', 'saddle'), long: tr('Седловая точка', 'Saddle point') },
    inflection: { short: tr('перегиб', 'inflection'), long: tr('Точка перегиба', 'Inflection point') },
  };
  const topics: { id: TopicId; label: string; hint: string }[] = [
    { id: 'diff', label: tr('Производные', 'Derivatives'), hint: tr(`Производная $f'$ говорит, насколько круто идёт график: это наклон касательной. Вторая производная $f''$ говорит, как меняется этот наклон.`, `The derivative $f'$ tells how steep the graph is: it is the slope of the tangent. The second derivative $f''$ tells how that slope changes.`) },
    { id: 'zeros', label: tr('Нули', 'Zeros'), hint: tr('Нули — точки, где график встречает горизонтальную ось. Решаем $f(x) = 0$.', 'Zeros are where the graph meets the horizontal axis. We solve $f(x) = 0$.') },
    { id: 'extrema', label: tr('Экстремумы', 'Extrema'), hint: tr("В самой высокой или низкой точке касательная горизонтальна, поэтому решаем $f'(x) = 0$. Затем смотрим знак $f''$: плюс — минимум, минус — максимум.", "At a peak or a valley the tangent is horizontal, so we solve $f'(x) = 0$. Then check the sign of $f''$: plus means minimum, minus means maximum.") },
    { id: 'inflection', label: tr('Точки перегиба', 'Inflection points'), hint: tr("В точке перегиба (Wendepunkt) график меняет изгиб: из «горки» становится «ямой» или наоборот. Там $f''(x) = 0$ и $f''$ меняет знак.", "At an inflection point the graph changes its bend, from a hill to a valley or back. There $f''(x) = 0$ and $f''$ changes sign.") },
  ];
  const data = a && (topic === 'diff' ? null : a[topic]);
  const shown = data?.points ?? (topic === 'diff' ? all : []);
  // в одной точке может быть и нуль, и экстремум: подпись одна
  const marks: Mark[] = [];
  if (layers.points && list[activeIdx].on) for (const p of shown) {
    const m = marks.find((q) => Math.abs(q.x - p.x) < 1e-6);
    if (m) m.label += `, ${kinds[p.kind].short}`;
    else if (Number.isFinite(p.y)) marks.push({ x: p.x, y: p.y, color, label: kinds[p.kind].short });
  }

  const y = fns?.f(x0) ?? NaN, slope = fns?.d1?.(x0) ?? NaN, bend = fns?.d2?.(x0) ?? NaN;
  const setTex = (id: number, t: string) => onState({ ...state, list: list.map((f) => (f.id === id ? { ...f, tex: t } : f)) });
  const res = !a ? null : topic === 'diff' ? a.diff : data?.run ?? null;
  const chip = (k: keyof typeof layers, label: string, c?: string) => (
    <button type="button" aria-pressed={layers[k]} onClick={() => setLayers({ ...layers, [k]: !layers[k] })}>{c && <i style={{ background: c }} />}{label}</button>
  );

  return (
    <>
      <div className="funcs">
        {list.map((f, i) => (
          <div className={i === activeIdx ? 'func active' : 'func'} key={f.id} style={{ '--c': COLORS[i] } as React.CSSProperties}>
            <span className="label" id={`fn-${f.id}`}><i />{NAMES[i]}(x) =</span>
            <MathInput functions value={f.tex} onChange={(t) => setTex(f.id, t)} onEnter={(t) => onState({ list: list.map((g) => (g.id === f.id ? { ...g, tex: t } : g)), active: f.id })} labelledBy={`fn-${f.id}`} />
            {list.length > 1 && <button type="button" className="pick" aria-pressed={i === activeIdx} onClick={() => onState({ ...state, active: f.id })}>{i === activeIdx ? tr('Исследуем', 'Studying') : tr('Исследовать', 'Study')}</button>}
            {list.length > 1 && <button type="button" className="pick" onClick={() => onState({ ...state, list: list.map((g) => (g.id === f.id ? { ...g, on: !g.on } : g)) })}>{f.on ? tr('Скрыть', 'Hide') : tr('Показать', 'Show')}</button>}
            {list.length > 1 && <IconButton line label={tr('Удалить функцию', 'Remove function')} d="M6 6l12 12M18 6L6 18" onClick={() => { const l = list.filter((g) => g.id !== f.id); onState({ list: l, active: f.id === state.active ? l[0].id : state.active }); }} />}
            {parsed[i].error && <output className="plain bad"><RichText>{parsed[i].error!}</RichText></output>}
          </div>
        ))}
        <ul className="examples">
          {list.length < NAMES.length && <li><button type="button" className="add" onClick={() => { const id = Math.max(...list.map((f) => f.id)) + 1; onState({ ...state, list: [...list, { id, tex: ['x', 'x^2', '\\cos(x)'][list.length - 1], on: true }] }); }}>+ {tr('Добавить функцию', 'Add a function')}</button></li>}
          {EXAMPLES.map((e) => <li key={e}><button type="button" onClick={() => { setTex(list[activeIdx].id, latex(parseFunction(e))); }}>{e}</button></li>)}
        </ul>
      </div>

      <div className="layers" role="group" aria-label={tr('Что показать', 'Layers')}>
        {chip('d1', `${name}′ ${tr('(наклон)', '(slope)')}`, D1)}
        {chip('d2', `${name}″ ${tr('(изгиб)', '(bend)')}`, D2)}
        {chip('tangent', tr('Касательная', 'Tangent'))}
        {chip('points', tr('Особые точки', 'Key points'))}
      </div>
      <Graph curves={curves} marks={tracing ? [] : marks} view={view} onView={setView} onX={(x) => { setTracing(false); setX0(x); }} onFit={fit}
        tangent={layers.tangent && list[activeIdx].on ? { x: x0, y, slope, link: layers.d1, colorF: color, colorD: D1 } : undefined} />

      {layers.tangent && a && (
        <div className="probe-row">
          <div className="player">
            <IconButton main label={tracing ? tr('Остановить', 'Stop') : tr('Провести касательную по графику', 'Slide the tangent along the graph')} onClick={() => { if (!tracing) setLayers({ ...layers, d1: true }); setTracing(!tracing); }} d={tracing ? 'M8 5v14M16 5v14' : 'M8 5v14l11-7z'} />
            <input type="range" min={view.x0} max={view.x1} step={(view.x1 - view.x0) / 1000} value={Math.max(view.x0, Math.min(view.x1, x0))} onChange={(e) => { setTracing(false); setX0(+e.target.value); }}
              style={{ '--p': `${Math.max(0, Math.min(100, ((x0 - view.x0) / (view.x1 - view.x0)) * 100))}%` } as React.CSSProperties} aria-label={tr('Точка на графике', 'Point on the graph')} />
            <span className="count">x = {round(x0)}</span>
          </div>
          <p className="readout">{Number.isFinite(y) && Number.isFinite(slope) ? <>
            {name}(x) = <b>{round(y)}</b>. {tr('Наклон касательной', 'Tangent slope')} {name}′(x) = <b>{round(slope)}</b>: {Math.abs(slope) < 0.005 ? tr('график здесь горизонтален', 'the graph is level here') : slope > 0 ? tr('функция растёт', 'the function is rising') : tr('функция убывает', 'the function is falling')}
            {Number.isFinite(bend) && <>; {name}″(x) = <b>{round(bend)}</b>{Math.abs(bend) >= 0.005 && <>: {bend > 0 ? tr('изгиб вверх, как у чаши', 'it bends upward like a cup') : tr('изгиб вниз, как у горки', 'it bends downward like a hill')}</>}</>}.
          </> : tr('В этой точке функция или её производная не определена.', 'The function or its derivative is undefined here.')}</p>
        </div>
      )}

      <div className="topics" role="group" aria-label={tr('Что исследовать', 'What to study')}>
        {topics.map((t) => <button type="button" key={t.id} aria-pressed={t.id === topic} onClick={() => { setTopic(t.id); setLayers((l) => ({ ...l, d1: l.d1 || t.id === 'extrema', d2: l.d2 || t.id === 'inflection' })); }}>{t.label}</button>)}
      </div>
      <p className="hint"><RichText>{topics.find((t) => t.id === topic)!.hint}</RichText></p>

      {topic === 'diff' && a?.d1 && (
        <p className="answer"><RichText>{`$f'(${a.v}) = ${latex(a.d1)}$`}</RichText>{a.d2 && <><br /><RichText>{`$f''(${a.v}) = ${latex(a.d2)}$`}</RichText></>}</p>
      )}
      {data && (data.points.length
        ? <ul className="points">{data.points.slice(0, 12).map((p) => (
          <li key={p.x}><button type="button" onClick={() => { setTracing(false); setX0(p.x); }}>
            <b>{kinds[p.kind].long}</b> <RichText>{`$\\left(${p.xl}${tr(';', ',')}\\; ${p.yl}\\right)$`}</RichText>{!p.exact && <small> {tr('приближённо', 'approximate')}</small>}
            <span><RichText>{p.why}</RichText></span>
          </button></li>
        ))}{data.points.length > 12 && <li className="hint">{tr(`И ещё ${data.points.length - 12}, все отмечены на графике.`, `And ${data.points.length - 12} more, all marked on the graph.`)}</li>}</ul>
        : <p className="answer">{data.summary}</p>)}
      {res ? <Viewer res={res} /> : a?.diff.error && <p className="error"><RichText>{a.diff.error.message}</RichText></p>}
    </>
  );
}

/** Окно, в которое попадают все особые точки (для периодических функций — ближайшие). */
function fitView(a: Analysis, all: Point[]): View {
  const near = all.length > 12 ? all.filter((p) => Math.abs(p.x) <= 7) : all;
  const xs = near.map((p) => p.x), lo = Math.min(-1, ...xs), hi = Math.max(1, ...xs), pad = Math.max(2, (hi - lo) * 0.35);
  const x0 = lo - pad, x1 = hi + pad;
  const f = at(a.f, a.v), ys = near.map((p) => p.y).filter(Number.isFinite), sample: number[] = [];
  for (let i = 0; i <= 200; i++) { const y = f(x0 + ((x1 - x0) * i) / 200); if (Number.isFinite(y)) sample.push(y); }
  sample.sort((p, q) => p - q);
  const q = (k: number) => sample[Math.floor(k * (sample.length - 1))] ?? 0;
  // крайние значения у степенных функций огромны, поэтому берём середину распределения
  const y0 = Math.min(0, ...ys, q(0.25)), y1 = Math.max(0, ...ys, q(0.75)), py = Math.max(1, (y1 - y0) * 0.3);
  return { x0, x1, y0: y0 - py, y1: y1 + py };
}
