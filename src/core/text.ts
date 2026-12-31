import { heard, sameWord } from './sound.js';

const SMALL = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

function spell(word: string): string[] {
  if (!/^\d{1,2}$/.test(word)) return [word];
  const n = Number(word);
  return n < 20 ? [SMALL[n]!] : [TENS[Math.trunc(n / 10) - 2]!, ...(n % 10 ? [SMALL[n % 10]!] : [])];
}

/** Words for comparison: lower case, no punctuation, small numbers spelled out. */
export const words = (text: string): string[] =>
  text.normalize('NFC').toLowerCase().replace(/[’']/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).flatMap(spell);

/**
 * Word error rate: (substitutions + insertions + deletions) / words in the reference.
 * With anyScript, "payment" and "पेमेंट" are the same word.
 */
export function wordErrorRate(reference: string, actual: string, anyScript = false): number {
  const r = words(reference).map(heard), a = words(actual).map(heard), same = anyScript ? sameWord : (x: { word: string }, y: { word: string }) => x.word === y.word;
  let row = Array.from({ length: a.length + 1 }, (_, i) => i);
  r.forEach((word, i) => {
    const next = [i + 1];
    a.forEach((other, j) => next.push(Math.min(row[j]! + (same(word, other) ? 0 : 1), row[j + 1]! + 1, next[j]! + 1)));
    row = next;
  });
  return r.length ? row[a.length]! / r.length : a.length ? 1 : 0;
}

export function clock(ms: number): string {
  const s = Math.floor(ms / 1000), two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
