import { useEffect, useRef, useState } from 'react';
import { type Lang, setLang, tr } from '../i18n';
import { FunctionsTab, type FunctionsState } from './FunctionsTab';
import { SolverTab, type SolverState } from './SolverTab';

type Tab = 'calc' | 'eq' | 'fn';
interface State { lang: Lang; tab: Tab; calc: SolverState; eq: SolverState; fn: FunctionsState }
interface Hot { data?: Partial<State>; snapshot(f: () => State): void }
const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;

const KEY = 'algebra-steps';
function initial(): State {
  let prefs: Partial<State> = {};
  try { prefs = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* хранилище недоступно */ }
  const start: State = {
    lang: prefs.lang === 'en' || prefs.lang === 'ru' ? prefs.lang : /^(ru|uk|be|kk)/i.test(navigator.language) ? 'ru' : 'en',
    tab: prefs.tab === 'eq' || prefs.tab === 'fn' ? prefs.tab : 'calc',
    calc: { tex: '2+3\\cdot4^2', actions: '', own: false },
    eq: { tex: '2x+3=x+7', actions: '', own: false },
    fn: { list: [{ id: 1, tex: 'x^3-3x', on: true }], active: 1 },
  };
  return hot?.data?.calc && hot.data.fn ? { ...start, ...hot.data } : start;
}

export function App() {
  const [s, setS] = useState(initial);
  setLang(s.lang);
  const live = useRef(s); live.current = s;
  useEffect(() => hot?.snapshot(() => live.current), []);
  useEffect(() => {
    document.documentElement.lang = s.lang;
    document.title = tr('Алгебра по шагам', 'Algebra step by step');
    try { localStorage.setItem(KEY, JSON.stringify({ lang: s.lang, tab: s.tab })); } catch { /* не страшно */ }
  }, [s.lang, s.tab]);

  const tabs: { id: Tab; label: string; hint: string }[] = [
    { id: 'calc', label: tr('Пример', 'Calculate'), hint: '2 + 2 = ?' },
    { id: 'eq', label: tr('Уравнение', 'Equation'), hint: tr('найти x', 'find x') },
    { id: 'fn', label: tr('Функции', 'Functions'), hint: tr('график, f′', 'graph, f′') },
  ];
  return (
    <main>
      <header>
        <h1>{tr('Алгебра по шагам', 'Algebra step by step')}</h1>
        <div className="langs" role="group" aria-label={tr('Язык', 'Language')}>
          {(['ru', 'en'] as const).map((l) => <button type="button" key={l} lang={l} aria-pressed={s.lang === l} onClick={() => setS({ ...s, lang: l })}>{l === 'ru' ? 'Русский' : 'English'}</button>)}
        </div>
      </header>
      <nav aria-label={tr('Тип задачи', 'Kind of problem')}>
        {tabs.map((t) => <button type="button" key={t.id} aria-current={s.tab === t.id ? 'page' : undefined} onClick={() => setS({ ...s, tab: t.id })}>{t.label}<small>{t.hint}</small></button>)}
      </nav>
      {s.tab === 'fn'
        ? <FunctionsTab state={s.fn} lang={s.lang} onState={(fn) => setS((p) => ({ ...p, fn }))} />
        : <SolverTab key={s.tab} mode={s.tab} state={s[s.tab]} lang={s.lang} onState={(v) => setS((p) => ({ ...p, [s.tab]: v }))} />}
    </main>
  );
}
