import katex from 'katex';
import { type Eq, type Node, children } from '../engine/ast';
import type { Step } from '../engine/run';
import { stateLatex } from '../engine/print';

/**
 * FLIP-анимация формул.
 *
 * KaTeX раскладывает каждое состояние в невидимом слое. Из раскладки извлекаются «глифы» —
 * буквы, знаки, черта дроби, знак корня — вместе с постоянным id из дерева выражений.
 * Затем глифы рисуются абсолютно, и кадр перехода считается как функция t ∈ [0, 1],
 * поэтому ползунок можно двигать в любую сторону и останавливать на полпути.
 */
interface Rect { x: number; y: number; w: number; h: number }
interface Glyph extends Rect { key: string; look: string; kind: 'text' | 'svg' | 'rule'; make: () => HTMLElement }
export interface Layout { glyphs: Glyph[]; height: number }
/** Все состояния стоят по центру сцены одной высоты, чтобы страница не прыгала. */
export function level(ls: Layout[]): Layout[] {
  const height = Math.max(...ls.map((l) => l.height));
  return ls.map((l) => ({ height, glyphs: l.glyphs.map((g) => ({ ...g, y: g.y + Math.round((height - l.height) / 2) })) }));
}

export function renderKatex(tex: string, el: HTMLElement) {
  katex.render(tex, el, { displayMode: true, output: 'html', trust: true, strict: false, throwOnError: false });
}

export function measure(eqs: Eq[], host: HTMLElement, width: number, minHeight: number): Layout {
  host.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'measure';
  host.append(box);
  renderKatex(stateLatex(eqs, true), box);
  const html = box.querySelector<HTMLElement>('.katex')!;
  const natural = html.getBoundingClientRect();
  const scale = Math.min(1, width / natural.width);
  if (scale < 1) box.style.fontSize = `${parseFloat(getComputedStyle(box).fontSize) * scale * 0.995}px`;

  const raw: Glyph[] = [];
  const seen = new Map<string, number>();
  const push = (el: Element, r: DOMRect, kind: Glyph['kind'], look: string, make: () => HTMLElement) => {
    const id = el.closest<HTMLElement>('[data-k]')?.dataset.k ?? 'none';
    const i = seen.get(id) ?? 0;
    seen.set(id, i + 1);
    raw.push({ key: `${id}#${i}`, look, kind, make, x: r.left, y: r.top, w: r.width, h: r.height });
  };
  const walk = document.createTreeWalker(html, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === 3) {
      const txt = n.textContent!;
      if (!txt.replace(/[\u200b\s]/g, '')) continue;
      range.selectNodeContents(n);
      const el = n.parentElement!, cs = getComputedStyle(el), r = range.getBoundingClientRect();
      const { fontFamily, fontSize, fontStyle, fontWeight } = cs;
      push(el, r, 'text', `${txt}|${fontFamily}|${fontStyle}`, () => {
        const s = document.createElement('span');
        s.textContent = txt;
        Object.assign(s.style, { fontFamily, fontSize, fontStyle, fontWeight, lineHeight: `${r.height}px` });
        return s;
      });
    } else if (n instanceof SVGSVGElement) {
      const tail = n.closest<HTMLElement>('.hide-tail'), wrap = tail ?? (n.parentElement as HTMLElement);
      const r = wrap.getBoundingClientRect(), own = n.getBoundingClientRect();
      const src = n;
      push(wrap, r, 'svg', `svg|${n.getAttribute('viewBox')}|${n.querySelector('path')?.getAttribute('d')?.length}`, () => {
        const s = document.createElement('span'), c = src.cloneNode(true) as SVGSVGElement;
        // черта корня тянется на всю ширину контейнера, лишнее обрезается
        const cw = tail ? '100%' : `${own.width}px`;
        c.setAttribute('width', cw); c.setAttribute('height', `${own.height}px`);
        c.style.cssText = `position:absolute;left:${own.left - r.left}px;top:${own.top - r.top}px;width:${cw};height:${own.height}px;fill:currentColor;stroke:none`;
        s.append(c);
        s.style.overflow = 'hidden';
        return s;
      });
    } else if (n instanceof HTMLElement && n.classList.contains('frac-line')) {
      const r = n.getBoundingClientRect(), h = Math.max(1, r.height);
      push(n, new DOMRect(r.left, r.top, r.width, h), 'rule', 'rule', () => {
        const s = document.createElement('span');
        s.style.background = 'currentColor';
        return s;
      });
    }
  }
  if (!raw.length) return { glyphs: [], height: minHeight };
  // центрируем по видимым границам формулы
  const x0 = Math.min(...raw.map((g) => g.x)), x1 = Math.max(...raw.map((g) => g.x + g.w));
  const full = html.getBoundingClientRect();
  const inner = [...html.querySelectorAll('.base')].map((b) => b.getBoundingClientRect());
  const y0 = Math.min(full.top, ...inner.map((r) => r.top)), y1 = Math.max(full.bottom, ...inner.map((r) => r.bottom));
  const height = Math.max(minHeight, y1 - y0 + 96);
  const dx = Math.round((width - (x1 - x0)) / 2 - x0), dy = Math.round((height - (y1 - y0)) / 2 - y0);
  host.innerHTML = '';
  return { glyphs: raw.map((g) => ({ ...g, x: g.x + dx, y: g.y + dy })), height };
}

/** Положение, размер и прозрачность спрайта в момент t. */
interface Pose extends Rect { o: number; hot: number }
interface Sprite { el: HTMLElement; w: number; h: number; kind: Glyph['kind']; pose: (t: number) => Pose }

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const lerp = (a: number, b: number, t: number) => (t <= 0 ? a : t >= 1 ? b : a + (b - a) * t);
const mix = (a: Rect, b: Rect, t: number): Rect => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });
const zoom = (r: Rect, k: number): Rect => ({ w: r.w * k, h: r.h * k, x: r.x + (r.w * (1 - k)) / 2, y: r.y + (r.h * (1 - k)) / 2 });
/** Прямоугольник размера g, центр которого совпадает с центром r. */
const centered = (g: Rect, r: Rect): Rect => ({ w: g.w, h: g.h, x: r.x + (r.w - g.w) / 2, y: r.y + (r.h - g.h) / 2 });
/** Знак другого размера: растягиваем от левого края, а не из центра. */
const resized = (g: Rect, o: Rect): Rect => ({ x: o.x, y: o.y + o.h - g.h, w: o.w, h: g.h });
function bounds(rs: Rect[]): Rect {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}
/** Стоит ли между двумя местами на той же строке что-то, что задел бы прямой полёт. */
const blocked = (p: Rect, q: Rect, by: Glyph[]) => {
  const l = Math.min(p.x + p.w, q.x + q.w), r = Math.max(p.x, q.x), t = Math.min(p.y, q.y), b = Math.max(p.y + p.h, q.y + q.h);
  return by.some((g) => g.kind === 'text' && g.x + g.w / 2 > l && g.x + g.w / 2 < r && g.y < b && g.y + g.h > t);
};
const idOf = (g: Glyph) => g.key.slice(0, g.key.lastIndexOf('#'));

/** id → id узла-родителя. */
function parentsOf(eqs: Eq[]): Map<string, string> {
  const m = new Map<string, string>();
  const walk = (n: Node) => children(n).forEach((c) => { m.set(c.id, n.id); walk(c); });
  for (const e of eqs) { walk(e.left); walk(e.right); }
  return m;
}
/** Сам символ, его узел и все узлы выше. */
function chain(id: string, up: Map<string, string>): string[] {
  const base = id.split('.')[0], out = base === id ? [id] : [id, base];
  for (let p = up.get(base); p; p = up.get(p)) out.push(p);
  return out;
}

/**
 * Переход между двумя раскладками. Этапы идут строго друг за другом, чтобы символы не наезжали:
 *   1) уходящие символы сходятся вместе (2 + 2 → точка) или гаснут;
 *   2) на этом месте появляется результат (4);
 *   3) всё остальное сдвигается и смыкается, переезжающие части летят по дуге;
 *   4) на освободившихся местах проявляются новые символы.
 * Лишние этапы пропускаются.
 */
export class Transition {
  private sprites: Sprite[] = [];
  constructor(layer: HTMLElement, a: Layout, b: Layout, from: Eq[], step: Pick<Step, 'eqs' | 'links' | 'moved' | 'down'>, fontPx: number) {
    layer.innerHTML = '';
    layer.style.height = `${a.height}px`;
    const A = new Map(a.glyphs.map((g) => [g.key, g])), B = new Map(b.glyphs.map((g) => [g.key, g]));
    const upA = parentsOf(from), upB = parentsOf(step.eqs);
    const source = new Map<string, string>(), target = new Map<string, string>();
    for (const l of step.links) {
      if (!source.has(l.to)) source.set(l.to, l.from);
      if (!target.has(l.from)) target.set(l.from, l.to);
    }
    const under = (gs: Glyph[], up: Map<string, string>, id: string) => gs.filter((g) => chain(idOf(g), up).includes(id));
    const gone = a.glyphs.filter((g) => !B.has(g.key)), born = b.glyphs.filter((g) => !A.has(g.key));

    // во что вливается уходящий символ
    const goal = new Map<Glyph, string>();
    for (const g of gone) { const id = chain(idOf(g), upA).find((c) => target.has(c)); if (id) goal.set(g, target.get(id)!); }
    // результат слияния: появляется там, где сошлись исходные символы
    const stays = a.glyphs.filter((g) => B.has(g.key));
    const merge = new Map<Glyph, { at: Rect; dx: number; dy: number }>();
    for (const id of new Set(goal.values())) {
      if (under(a.glyphs, upA, id).length) continue; // цель уже есть в формуле, просто летим к ней
      const parts = gone.filter((g) => goal.get(g) === id);
      const made = born.filter((g) => !merge.has(g) && chain(idOf(g), upB).includes(id));
      if (!made.some((g) => g.kind === 'text')) continue;
      const box = bounds(made);
      // слагаемые могут стоять порознь (3 + x + 4): сходимся у той группы, где потом встанет результат
      const groups: Glyph[][] = [];
      for (const g of [...parts].sort((p, q) => p.x - q.x)) {
        const last = groups.find((c) => !blocked(bounds(c), g, stays));
        if (last) last.push(g); else groups.push([g]);
      }
      const mid = (r: Rect) => r.x + r.w / 2;
      const at = groups.map(bounds).sort((p, q) => Math.abs(mid(p) - mid(box)) - Math.abs(mid(q) - mid(box)))[0];
      const dx = at.x + at.w / 2 - box.x - box.w / 2, dy = at.y + at.h / 2 - box.y - box.h / 2;
      made.forEach((g) => merge.set(g, { at, dx, dy }));
    }
    // копия символа, который остаётся на месте
    const copyOf = new Map<Glyph, Glyph>();
    for (const g of born) {
      if (merge.has(g) || g.kind !== 'text') continue;
      const [id, i] = [idOf(g), g.key.slice(g.key.lastIndexOf('#'))], [base, suf] = id.split('.');
      const src = source.get(id) ?? (suf && source.get(base) ? `${source.get(base)}.${suf}` : undefined);
      const s = src && A.get(src + i);
      if (s && B.has(s.key)) copyOf.set(g, s);
    }

    const inSet = (set: Set<string>, id: string) => set.has(id) || set.has(id.split('.')[0]);
    const up = new Set(step.moved), down = new Set(step.down);
    // часть, которая уходит вниз (множитель → знаменатель), летит под формулой, а не через неё
    const rise = (gs: Glyph[]) => { const m = gs.filter((g) => inSet(up, idOf(g))); return m.length ? bounds(m).y + bounds(m).h / 2 : 0; };
    const under0 = rise(b.glyphs) - rise(a.glyphs) > fontPx * 0.35 && rise(a.glyphs) > 0;
    const arcOf = (id: string) => (inSet(up, id) ? (under0 ? -1 : 1) : inSet(down, id) ? -1 : 0);
    const shifts = copyOf.size > 0 || merge.size > 0 || stays.some((g) => { const t = B.get(g.key)!; return Math.abs(t.x - g.x) + Math.abs(t.y - g.y) > 1; });
    const fresh = born.some((g) => !merge.has(g) && !copyOf.has(g));

    // границы этапов на отрезке [0, 1]
    const out = gone.length ? (goal.size ? 0.34 : 0.22) : 0;
    const pop = merge.size ? out + 0.14 : out;
    const end = fresh ? 0.8 : 0.97;
    const span = (t: number, p: number, q: number) => ease(clamp((t - p) / (q - p)));
    const moveT = (t: number) => (shifts ? span(t, pop, end) : t >= pop ? 1 : 0);

    // дуга тем выше, чем выше сам летящий кусок, — иначе он заденет остальную формулу
    const fly = a.glyphs.filter((g) => arcOf(idOf(g)));
    const flights = fly.length ? [...fly, ...b.glyphs.filter((g) => arcOf(idOf(g)))] : [];
    const zone = flights.length ? bounds(flights) : null;
    const wall = zone ? [...a.glyphs, ...b.glyphs].filter((g) => !arcOf(idOf(g)) && g.x + g.w > zone.x && g.x < zone.x + zone.w).map((g) => g.y) : [];
    const clear = zone && wall.length ? Math.max(...flights.map((g) => g.y + g.h)) - Math.min(...wall) + fontPx * 0.1 : 0;
    const lift = Math.min(fontPx * 2.2, Math.max(fontPx * 0.95, fly.length ? bounds(fly).h * 0.7 + fontPx * 0.25 : 0, under0 ? 0 : clear));
    const arc = (m: number) => Math.sin(Math.PI * clamp(m)) ** 0.45 * lift;

    const add = (g: Glyph, pose: Sprite['pose']) => {
      const el = g.make();
      el.classList.add('glyph');
      el.style.width = g.kind === 'text' ? 'auto' : `${g.w}px`;
      el.style.height = `${g.h}px`;
      layer.append(el);
      this.sprites.push({ el, w: g.w, h: g.h, kind: g.kind, pose });
    };

    for (const g of a.glyphs) {
      const dir = arcOf(idOf(g)), t = B.get(g.key);
      if (t) {
        const along = (s: number, p: Rect, q: Rect, o: number): Pose => {
          const m = moveT(s), r = mix(p, q, m);
          return { ...r, y: r.y - arc(m) * dir, o, hot: dir && inSet(up, idOf(g)) ? Math.sin(Math.PI * clamp(s)) : 0 };
        };
        if (t.look === g.look) { add(t, (s) => along(s, g, t, 1)); continue; }
        // символ меняет вид на ходу (+ → −): старый гаснет, и только потом виден новый
        const far = g.kind === 'svg' ? resized(g, t) : centered(g, t), near = t.kind === 'svg' ? resized(t, g) : centered(t, g);
        add(g, (s) => along(s, g, far, 1 - clamp((moveT(s) - 0.3) / 0.2)));
        add(t, (s) => along(s, near, t, clamp((moveT(s) - 0.5) / 0.2)));
        continue;
      }
      const id = goal.get(g), hits = id ? under(a.glyphs, upA, id) : [];
      const made = id ? [...merge].find(([m]) => chain(idOf(m), upB).includes(id)) : undefined;
      if (id && (hits.length || made)) {
        const parts = gone.filter((o) => goal.get(o) === id), box = bounds(parts);
        const own = hits.find((h) => idOf(h) === id && h.look === g.look);
        const at = own ?? (hits.length ? bounds(hits) : made![1].at);
        const spot = own ? centered(g, own) : (() => {
          // группа сжимается к общему центру, сохраняя порядок символов
          const k = hits.length || made![1].at.w < box.w - 1 ? 0.15 : 0.55;
          const c = { x: at.x + at.w / 2 + (g.x + g.w / 2 - box.x - box.w / 2) * k, y: at.y + at.h / 2 + (g.y + g.h / 2 - box.y - box.h / 2) * k };
          return zoom({ w: g.w, h: g.h, x: c.x - g.w / 2, y: c.y - g.h / 2 }, 0.6);
        })();
        const over = dir || (blocked(g, spot, stays) ? 1 : 0);
        add(g, (s) => {
          const m = span(s, 0, out), r = mix(g, spot, m);
          return { ...r, y: r.y - arc(m) * over, o: 1 - clamp((s / out - 0.72) / 0.28), hot: clamp(s / out) };
        });
      } else {
        add(g, (s) => { const m = span(s, 0, out); return { ...zoom(g, 1 - 0.3 * m), o: 1 - m, hot: m }; });
      }
    }
    for (const g of born) {
      const m0 = merge.get(g), c = copyOf.get(g);
      if (m0) {
        const start: Rect = { ...g, x: g.x + m0.dx, y: g.y + m0.dy };
        add(g, (s) => {
          const p = span(s, out - 0.02, pop), r = mix(start, g, moveT(s));
          return { ...(p < 1 ? zoom(r, 0.6 + 0.4 * p) : r), o: p, hot: 1 - clamp((s - pop) / (1 - pop)) };
        });
      } else if (c) {
        const start = centered(g, c);
        add(g, (s) => { const m = moveT(s), r = mix(start, g, m); return { ...r, y: r.y - arc(m) * 0.6, o: clamp(m / 0.08), hot: 1 - clamp((s - end) / (1 - end + 1e-6)) }; });
      } else {
        const from = shifts || gone.length ? Math.max(end - 0.02, pop) : 0;
        add(g, (s) => { const p = span(s, from, 0.99); return { ...zoom(g, 0.75 + 0.25 * p), o: p, hot: 1 - p }; });
      }
    }
  }

  frame(t: number) {
    for (const s of this.sprites) {
      const p = s.pose(t), k = p.h / s.h;
      if (s.kind === 'text') s.el.style.transform = Math.abs(k - 1) < 1e-4 ? `translate(${p.x}px, ${p.y}px)` : `translate(${p.x}px, ${p.y}px) scale(${k})`;
      else if (s.kind === 'svg') {
        s.el.style.width = `${p.w / k}px`;
        s.el.style.transform = `translate(${p.x}px, ${p.y}px) scale(${k})`;
      } else {
        s.el.style.width = `${p.w}px`;
        s.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
      const hot = t <= 0 || t >= 1 ? 0 : clamp(p.hot * 1.8);
      s.el.style.opacity = String(p.o);
      s.el.style.visibility = p.o < 0.004 ? 'hidden' : 'visible';
      s.el.style.color = hot > 0.01 ? `color-mix(in srgb, var(--accent) ${Math.round(hot * 100)}%, var(--ink))` : '';
    }
  }
}
