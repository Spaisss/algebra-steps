import katex from 'katex';
import { memo } from 'react';

/** Текст, в котором формулы записаны между знаками $…$. */
export const RichText = memo(({ children }: { children: string }) => (
  <>
    {children.split('$').map((p, i) => i % 2
      ? <span key={i} dangerouslySetInnerHTML={{ __html: katex.renderToString(p, { output: 'html', strict: false, throwOnError: false }) }} />
      : p)}
  </>
));
