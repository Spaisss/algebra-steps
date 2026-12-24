import { useEffect } from 'react';
import type { RunResult } from '../engine/run';
import { stateLatex } from '../engine/print';
import { tr } from '../i18n';
import { RichText } from './RichText';
import { Stage } from './Stage';
import { usePlayer } from './usePlayer';

/** Большая формула, плеер, ответ и список шагов. */
export function Viewer({ res, stale, answer }: { res: RunResult; stale?: boolean; answer?: React.ReactNode }) {
  const player = usePlayer(res.steps.length);
  const { load, pos, last } = player;
  useEffect(() => { load(res.steps.length, true); }, [res, load]);

  const at = Math.max(0, Math.min(last, Math.ceil(pos - 1e-6)));
  const step = res.steps[at];
  const notes = [...new Set(res.steps.slice(0, at + 1).flatMap((s) => s.notes))];
  const fresh = new Set(step?.notes);
  const playLabel = player.playing ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play');

  return (
    <>
      <section className={stale ? 'viewer stale' : 'viewer'} aria-label={tr('Решение', 'Solution')}>
        <Stage steps={res.steps} pos={pos} />
        <div className="caption" aria-live={player.playing ? 'off' : 'polite'}>
          {step && <p key={at}><RichText>{step.text}</RichText></p>}
          {res.error && pos >= last && <p className="error" role="alert"><RichText>{res.error.message}</RichText></p>}
        </div>
        <div className="player">
          <IconButton label={tr('Назад', 'Back')} onClick={player.prev} disabled={pos <= 0} d="M18 5v14L8 12zM6 5v14" />
          <IconButton main label={playLabel} onClick={player.playing ? player.pause : player.play} disabled={!last} d={player.playing ? 'M8 5v14M16 5v14' : 'M8 5v14l11-7z'} />
          <IconButton label={tr('Вперёд', 'Forward')} onClick={player.next} disabled={pos >= last} d="M6 5v14l10-7zM18 5v14" />
          <IconButton line label={tr('Заново', 'Restart')} onClick={player.restart} disabled={!last} d="M4 4v6h6M4.5 10a8 8 0 1 1-.5 5" />
          <input type="range" min={0} max={last || 1} step={0.01} value={Math.min(pos, last)} disabled={!last} onChange={(e) => player.seek(+e.target.value)}
            style={{ '--p': `${last ? (pos / last) * 100 : 0}%` } as React.CSSProperties}
            aria-label={tr('Шаг решения', 'Solution step')} aria-valuetext={`${at} / ${last}`} />
          <span className="count">{at} / {last}</span>
          <button type="button" className="rate" onClick={player.cycle} aria-label={tr('Скорость', 'Speed')} title={tr('Скорость', 'Speed')}>{player.rate}×</button>
        </div>
        {res.actions.length > 0 && (
          <ol className="chain">
            {res.actions.map((a, i) => {
              const first = res.steps.findIndex((s) => s.action === i);
              const cls = res.error?.action === i ? 'bad' : step?.action === i ? 'now' : '';
              return <li key={i}><button type="button" className={cls} disabled={first < 0} onClick={() => player.seek(first - 1)}>{a || tr('(пусто)', '(empty)')}</button></li>;
            })}
          </ol>
        )}
      </section>

      {answer}
      {res.answer && <p className="answer">{tr('Ответ', 'Answer')}: <RichText>{`$${res.answer}$`}</RichText></p>}

      {res.steps.length > 1 && (
        <section className="solution">
          <h2>{tr('Решение по шагам', 'Step by step')}</h2>
          <ol start={0}>
            {res.steps.map((s, i) => (
              <li key={i}>
                <button type="button" className={i === at ? 'now' : ''} onClick={() => player.seek(i)}>
                  <span className="why"><RichText>{s.text}</RichText></span>
                  <span className="what"><RichText>{`$\\displaystyle ${stateLatex(s.eqs)}$`}</RichText></span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {notes.length > 0 && (
        <section className="notes">
          <h2>{tr('Условия и предупреждения', 'Conditions and warnings')}</h2>
          <ul>{notes.map((n) => <li key={n} className={fresh.has(n) ? 'fresh' : ''}><RichText>{n}</RichText></li>)}</ul>
        </section>
      )}
    </>
  );
}

export function IconButton({ d, label, line, main, ...p }: { d: string; label: string; line?: boolean; main?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={main ? 'icon main' : 'icon'} aria-label={label} title={label} {...p}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill={line ? 'none' : 'currentColor'} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
    </button>
  );
}
