const VISIBLE = /[^\s\p{C}\p{Z}\u115f\u1160\u2800\u3164\uffa0]/u;

export const isVisible = (text) => VISIBLE.test(text);

export function clip(text, max) {
  const cut = text.slice(0, max);
  return cut.isWellFormed() || !text.isWellFormed() ? cut : cut.slice(0, -1);
}

export const cleaned = (text, max = Infinity) => (isVisible(text) ? clip(text.trim(), max) : '');
