export type Lang = 'ru' | 'en';
let current: Lang = 'ru';
export const setLang = (l: Lang) => { current = l; };
export const getLang = () => current;
/** Текст на текущем языке. Вызывать в момент показа, а не при загрузке модуля. */
export const tr = (ru: string, en: string) => (current === 'ru' ? ru : en);
