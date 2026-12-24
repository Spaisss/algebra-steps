import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Step } from '../engine/run';
import { tr } from '../i18n';
import { stateText } from '../engine/print';
import { type Layout, Transition, level, measure } from './flip';

/** Большая формула. pos — положение плеера: 2.4 значит «40 % пути от шага 2 к шагу 3». */
export function Stage({ steps, pos }: { steps: Step[]; pos: number }) {
  const outer = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null), probe = useRef<HTMLDivElement>(null);
  const cache = useRef<{ steps?: Step[]; width: number; layouts: Layout[]; seg: number; tr?: Transition }>({ width: 0, layouts: [], seg: -1 });
  const [size, setSize] = useState(0);
  const [fonts, setFonts] = useState(false);

  useEffect(() => {
    let live = true;
    const names = ['KaTeX_Main', 'KaTeX_Size1', 'KaTeX_Size2', 'KaTeX_Size3', 'KaTeX_Size4'].map((f) => `20px ${f}`);
    Promise.allSettled([...names, 'italic 20px KaTeX_Math'].map((f) => document.fonts.load(f))).then(() => live && setFonts(true));
    const ro = new ResizeObserver(() => outer.current && setSize(outer.current.clientWidth));
    ro.observe(outer.current!);
    return () => { live = false; ro.disconnect(); };
  }, []);

  useLayoutEffect(() => {
    const c = cache.current;
    if (!fonts || !size || !steps.length) { if (layer.current && !steps.length) layer.current.innerHTML = ''; c.seg = -1; return; }
    if (c.steps !== steps || c.width !== size) {
      const layouts = level(steps.map((s) => measure(s.eqs, probe.current!, size - 32, 200)));
      Object.assign(c, { steps, width: size, layouts, seg: -1 });
    }
    const at = (i: number) => c.layouts[i];
    const n = steps.length;
    const seg = Math.max(0, Math.min(Math.floor(pos), n - 2));
    if (c.seg !== seg || !c.tr) {
      const next = Math.min(seg + 1, n - 1);
      const px = parseFloat(getComputedStyle(probe.current!).fontSize);
      c.tr = new Transition(layer.current!, at(seg), at(next), steps[seg].eqs, n > 1 ? steps[next] : { eqs: steps[seg].eqs, links: [], moved: [], down: [] }, px);
      c.seg = seg;
    }
    c.tr.frame(pos - seg);
  }, [steps, pos, size, fonts]);

  const now = steps[Math.min(steps.length - 1, Math.round(pos))];
  return (
    <div className="stage" ref={outer} role="img" aria-label={now ? stateText(now.eqs) : tr('Формула не введена', 'No formula')}>
      <div className="probe" ref={probe} aria-hidden="true" />
      <div className="layer" ref={layer} aria-hidden="true" />
    </div>
  );
}
