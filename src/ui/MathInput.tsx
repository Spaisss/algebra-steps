import 'mathlive/fonts.css';
import 'mathlive/static.css';
import { MathfieldElement } from 'mathlive';
import { useEffect, useRef } from 'react';
import { parseFunction, parseProblem } from '../engine/parse';
import { eqLatex, latex } from '../engine/print';

MathfieldElement.fontsDirectory = null;
MathfieldElement.soundsDirectory = null;

/** functions: поле функции — понимает sin, cos, ln, π. */
export function MathInput({ value, onChange, onEnter, labelledBy, functions = false }: { functions?: boolean; value: string; onChange: (tex: string) => void; /** получает то, что в поле прямо сейчас: быстрый Enter обгоняет перерисовку */ onEnter: (tex: string) => void; labelledBy: string }) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement>(null);
  const cb = useRef({ onChange, onEnter });
  cb.current = { onChange, onEnter };

  useEffect(() => {
    const mf = new MathfieldElement();
    mf.setAttribute('aria-labelledby', labelledBy);
    host.current!.append(mf);
    mf.smartMode = false;
    mf.menuItems = [];
    // буквы остаются буквами: без автозамены «pi», «in», «dx»
    mf.inlineShortcuts = { sqrt: '\\sqrt{#?}', '*': '\\cdot',
      ...(functions ? { sin: '\\sin', cos: '\\cos', tan: '\\tan', tg: '\\tan', ln: '\\ln', pi: '\\pi' } : {}) };
    mf.addEventListener('input', () => cb.current.onChange(mf.value));
    mf.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); cb.current.onEnter(mf.value); }
      else if (e.key === '=') {
        // «=» внутри степени или дроби не бывает: сначала выходим наружу
        for (let i = 0, p = -1; i < 12 && p !== mf.position; i++) { p = mf.position; mf.executeCommand('moveAfterParent'); }
      }
    }, { capture: true });
    // вставка обычного текста «sqrt(x)=90/y» — сразу в виде формулы
    mf.addEventListener('paste', (e) => {
      const src = e.clipboardData?.getData('text/plain') ?? '';
      if (src.includes('\\')) return;
      try {
        const tex = functions ? latex(parseFunction(src, false)) : eqLatex(parseProblem(src, false));
        e.preventDefault(); e.stopPropagation();
        mf.setValue(tex, { silenceNotifications: true });
        cb.current.onChange(tex);
      } catch { /* не целый пример — вставит сам MathLive */ }
    }, { capture: true });
    field.current = mf;
    return () => mf.remove();
  }, [labelledBy, functions]);
  useEffect(() => {
    const mf = field.current!;
    if (mf.value !== value) mf.setValue(value, { silenceNotifications: true });
  }, [value]);
  return <div className="mathinput" ref={host} />;
}
