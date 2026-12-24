/** Ошибка, понятная человеку. Формулы внутри текста — между знаками $…$. */
export class MathError extends Error {}
/** В этой ветке нет действительных решений. */
export class NoSolution extends MathError {}
