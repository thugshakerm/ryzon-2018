const HIGHEST = 1e9;

export function wholeFrom(value, lowest, otherwise = lowest, highest = HIGHEST) {
  const n = Math.floor(Number(value));
  return Math.min(highest, Math.max(lowest, n || otherwise));
}
