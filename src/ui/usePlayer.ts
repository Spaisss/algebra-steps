import { useCallback, useEffect, useRef, useState } from 'react';

const MOVE = 2000, REST = 500;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Плеер: pos плавно едет к цели; на целых значениях — пауза, чтобы успеть рассмотреть шаг. */
export function usePlayer(count: number) {
  const last = Math.max(0, count - 1);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const s = useRef({ pos: 0, target: null as number | null, rest: 0, rate: 1, raf: 0, t: 0 });

  const [rate, setRate] = useState(1);
  s.current.rate = rate;

  const put = useCallback((p: number) => { s.current.pos = p; setPos(p); }, []);
  const stop = useCallback(() => { cancelAnimationFrame(s.current.raf); s.current.raf = 0; }, []);

  const go = useCallback((target: number, speed: number, play: boolean) => {
    stop();
    const c = s.current;
    c.target = target; c.t = performance.now(); c.rest = play && Number.isInteger(c.pos) ? 350 : 0;
    setPlaying(play);
    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - c.t)); c.t = now;
      if (c.rest > 0) c.rest -= dt;
      else {
        const dir = Math.sign(target - c.pos);
        const stopAt = dir > 0 ? Math.floor(c.pos + 1e-9) + 1 : Math.ceil(c.pos - 1e-9) - 1;
        let p = reduced() ? stopAt : c.pos + (dir * dt * speed * c.rate) / MOVE;
        if ((p - stopAt) * dir >= 0) { p = stopAt; c.rest = play ? (reduced() ? 1500 : REST) / c.rate : 0; }
        if ((p - target) * dir >= 0) { put(target); c.raf = 0; setPlaying(false); return; }
        put(p);
      }
      c.raf = requestAnimationFrame(tick);
    };
    if (target === c.pos) { setPlaying(false); return; }
    c.raf = requestAnimationFrame(tick);
  }, [put, stop]);

  useEffect(() => stop, [stop]);

  return {
    pos, playing, last, rate,
    /** Скорость по кругу: 1 → 2 → 0.5 */
    cycle: () => setRate((r) => (r === 1 ? 2 : r === 2 ? 0.5 : 1)),
    play: () => { if (s.current.pos >= last) put(0); go(last, 1, true); },
    pause: () => { stop(); setPlaying(false); },
    next: () => go(Math.min(last, Math.floor(s.current.pos + 1e-6) + 1), 1.15, false),
    prev: () => go(Math.max(0, Math.ceil(s.current.pos - 1e-6) - 1), 1.8, false),
    restart: () => { put(0); go(last, 1, true); },
    seek: (p: number) => { stop(); setPlaying(false); put(Math.max(0, Math.min(last, p))); },
    /** Новая цепочка шагов: начать с первого и сразу проиграть. */
    load: useCallback((n: number, autoplay: boolean) => { stop(); put(0); setPlaying(false); if (autoplay && n > 1) go(n - 1, 1, true); }, [go, put, stop]),
  };
}
