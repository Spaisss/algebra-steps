import { useEffect, useMemo, useRef, useState } from 'react';
import { tr } from '../i18n';
import { IconButton } from './Viewer';

export interface Curve { id: string; label: string; color: string; fn: (x: number) => number; dash?: boolean; /** рисовать только до этого x */ until?: number }
export interface Mark { x: number; y: number; color: string; label: string }
export interface View { x0: number; x1: number; y0: number; y1: number }
export interface Tangent { x: number; y: number; slope: number; /** точка на графике f′ */ link: boolean; colorF: string; colorD: string }

/** Круглый шаг сетки: 1, 2 или 5 на степень десяти. */
function tick(span: number, px: number) {
  const raw = (span * 70) / px, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
  return p * (m > 5 ? 10 : m > 2 ? 5 : m > 1 ? 2 : 1);
}
const show = (x: number) => String(Number(x.toPrecision(10))).replace('-', '−');
export const round = (x: number) => (Number.isFinite(x) ? show(Number(x.toFixed(2)) + 0) : tr('нет', 'none'));

export function Graph({ curves, marks, view, onView, tangent, onX, onFit }: {
  curves: Curve[]; marks: Mark[]; view: View; onView: (v: View) => void; tangent?: Tangent; onX: (x: number) => void; onFit: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 420 });
  const [hover, setHover] = useState<number | null>(null);
  const live = useRef({ view, onView, size }); live.current = { view, onView, size };
  const drag = useRef({ pts: new Map<number, { x: number; y: number }>(), point: false });

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * 0.002), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); };
  }, []);
  const zoomAt = (k: number, fx: number, fy: number) => {
    const { view: v, onView: set } = live.current, w = v.x1 - v.x0, h = v.y1 - v.y0;
    if ((k > 1 && Math.max(w, h) > 1e5) || (k < 1 && Math.min(w, h) < 1e-3)) return;
    const cx = v.x0 + w * fx, cy = v.y1 - h * fy;
    set({ x0: cx - w * k * fx, x1: cx + w * k * (1 - fx), y1: cy + h * k * fy, y0: cy - h * k * (1 - fy) });
  };

  const { w, h } = size;
  const X = (x: number) => ((x - view.x0) / (view.x1 - view.x0)) * w;
  const Y = (y: number) => ((view.y1 - y) / (view.y1 - view.y0)) * h;
  const inv = (px: number) => view.x0 + (px / w) * (view.x1 - view.x0);

  const paths = useMemo(() => curves.map((c) => {
    let d = '', prev = NaN, end: { x: number; y: number } | null = null;
    const span = view.y1 - view.y0;
    for (let px = 0; px <= w; px += 1) {
      const x = inv(px);
      if (c.until !== undefined && x > c.until) break;
      const y = c.fn(x);
      if (!Number.isFinite(y)) { prev = NaN; continue; }
      // разрыв: скачок через весь экран не соединяем
      const jump = Number.isFinite(prev) && Math.abs(y - prev) > span && (y - view.y0) * (prev - view.y0) < 0 && (y - view.y1) * (prev - view.y1) < 0;
      const cy = Math.max(-h * 2, Math.min(h * 3, Y(y)));
      d += `${Number.isFinite(prev) && !jump ? 'L' : 'M'}${px} ${cy.toFixed(2)}`;
      if (cy > 14 && cy < h - 14 && px < w - 76) end = { x: px, y: cy };
      prev = y;
    }
    return { d, end };
  }), [curves, view, w, h]);

  const sx = tick(view.x1 - view.x0, w), sy = tick(view.y1 - view.y0, h);
  const ticks = (a: number, b: number, s: number) => { const out: number[] = []; for (let i = Math.ceil(a / s); i * s <= b && out.length < 60; i++) out.push(i * s); return out; };
  const axisX = Math.max(0, Math.min(h, Y(0))), axisY = Math.max(0, Math.min(w, X(0)));

  const down = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    box.current!.setPointerCapture(e.pointerId);
    drag.current.pts.set(e.pointerId, { x, y });
    drag.current.point = drag.current.pts.size === 1 && !!tangent && Math.hypot(X(tangent.x) - x, Y(tangent.y) - y) < 26;
  };
  const move = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, { pts, point } = drag.current;
    const p = pts.get(e.pointerId);
    if (!p) { setHover(e.pointerType === 'mouse' ? x : null); return; }
    setHover(null);
    if (point) onX(inv(x));
    else if (pts.size === 2) {
      const o = [...pts].find(([id]) => id !== e.pointerId)![1];
      const k = Math.hypot(p.x - o.x, p.y - o.y) / Math.max(10, Math.hypot(x - o.x, y - o.y));
      zoomAt(k, (x + o.x) / 2 / w, (y + o.y) / 2 / h);
    } else {
      const dx = ((x - p.x) / w) * (view.x1 - view.x0), dy = ((y - p.y) / h) * (view.y1 - view.y0);
      onView({ x0: view.x0 - dx, x1: view.x1 - dx, y0: view.y0 + dy, y1: view.y1 + dy });
    }
    pts.set(e.pointerId, { x, y });
  };
  const up = (e: React.PointerEvent) => { drag.current.pts.delete(e.pointerId); drag.current.point = false; };

  const t = tangent && Number.isFinite(tangent.y) && Number.isFinite(tangent.slope) ? tangent : null;
  const line = t && { a: t.y + t.slope * (view.x0 - t.x), b: t.y + t.slope * (view.x1 - t.x) };
  const hx = hover === null ? 0 : inv(hover);

  return (
    <div className="graph" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(null)}>
      <svg width={w} height={h} role="img" aria-label={`${tr('График', 'Graph')}: ${curves.map((c) => c.label).join(', ')}`}>
        <g className="grid">
          {ticks(view.x0, view.x1, sx).map((x) => <line key={`x${x}`} x1={X(x)} x2={X(x)} y1={0} y2={h} />)}
          {ticks(view.y0, view.y1, sy).map((y) => <line key={`y${y}`} x1={0} x2={w} y1={Y(y)} y2={Y(y)} />)}
        </g>
        <g className="axes"><line x1={0} x2={w} y1={axisX} y2={axisX} /><line x1={axisY} x2={axisY} y1={0} y2={h} /></g>
        <g className="ticks">
          {ticks(view.x0, view.x1, sx).filter((x) => Math.abs(x) > sx / 2 && X(x) > 14 && X(x) < w - 14).map((x) => <text key={x} x={X(x)} y={axisX > h - 22 ? h - 6 : axisX + 16} textAnchor="middle">{show(x)}</text>)}
          {ticks(view.y0, view.y1, sy).filter((y) => Math.abs(y) > sy / 2 && Y(y) > 10 && Y(y) < h - 10).map((y) => <text key={y} x={axisY < 40 ? axisY + 6 : axisY - 6} y={Y(y) + 4} textAnchor={axisY < 40 ? 'start' : 'end'}>{show(y)}</text>)}
        </g>
        {curves.map((c, i) => <path key={c.id} d={paths[i].d} className="curve" stroke={c.color} strokeDasharray={c.dash ? '8 5' : undefined} />)}
        {t && line && (
          <g>
            {t.link && Number.isFinite(t.slope) && <line className="guide" x1={X(t.x)} x2={X(t.x)} y1={Y(t.y)} y2={Y(t.slope)} />}
            <line className="tangent" x1={0} x2={w} y1={Y(line.a)} y2={Y(line.b)} />
            <path className="rise" d={`M${X(t.x)} ${Y(t.y)}H${X(t.x + 1)}V${Y(t.y + t.slope)}`} stroke={t.colorD} />
          </g>
        )}
        {marks.filter((m) => m.x >= view.x0 && m.x <= view.x1).map((m, i) => {
          const right = X(m.x) > w - 110;
          return <g key={i} className="mark"><circle cx={X(m.x)} cy={Y(m.y)} r={5} fill={m.color} />{marks.length <= 8 && <text x={X(m.x) + (right ? -10 : 10)} y={Y(m.y) - 10} textAnchor={right ? 'end' : 'start'}>{m.label}</text>}</g>;
        })}
        {t && t.link && <circle className="dot" cx={X(t.x)} cy={Y(t.slope)} r={5} fill={t.colorD} />}
        {t && <circle className="dot" cx={X(t.x)} cy={Y(t.y)} r={7} fill={t.colorF} />}
        {curves.map((c, i) => paths[i].end && <text key={c.id} className="name" x={paths[i].end!.x + 6} y={paths[i].end!.y + 4 + (paths.slice(0, i).some((p) => p.end && Math.abs(p.end.y - paths[i].end!.y) < 16 && Math.abs(p.end.x - paths[i].end!.x) < 30) ? 17 : 0)}>{c.label}</text>)}
        {hover !== null && <line className="hair" x1={hover} x2={hover} y1={0} y2={h} />}
      </svg>
      {hover !== null && (
        <div className="tip" style={hover > w / 2 ? { right: w - hover + 12 } : { left: hover + 12 }}>
          <b>x = {round(hx)}</b>
          {curves.map((c) => <span key={c.id}><i style={{ background: c.color }} />{c.label} = {round(c.fn(hx))}</span>)}
        </div>
      )}
      <div className="zoom" onPointerDown={(e) => e.stopPropagation()}>
        <IconButton line label={tr('Приблизить', 'Zoom in')} onClick={() => zoomAt(0.7, 0.5, 0.5)} d="M12 5v14M5 12h14" />
        <IconButton line label={tr('Отдалить', 'Zoom out')} onClick={() => zoomAt(1.43, 0.5, 0.5)} d="M5 12h14" />
        <IconButton line label={tr('Показать всё', 'Fit')} onClick={onFit} d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
      </div>
    </div>
  );
}
