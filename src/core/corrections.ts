import type { Correction } from './settings.js';

const LETTER = '[\\p{L}\\p{M}\\p{N}]';

/** Replaces whole words and phrases, in any capitalisation. Each part of the text is corrected at most once. */
export function corrector(corrections: readonly Correction[]): (text: string) => string {
  if (!corrections.length) return (text) => text;
  const key = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  const replacements = new Map(corrections.toReversed().map((c) => [key(c.from), c.to]));
  // Longer phrases first, so "cube control plane" wins over "cube control".
  const phrases = [...replacements.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&').replace(/ /g, '\\s+'));
  const pattern = new RegExp(`(?<!${LETTER})(?:${phrases.join('|')})(?!${LETTER})`, 'giu');
  return (text) => text.normalize('NFC').replace(pattern, (found) => replacements.get(key(found)) ?? found).replace(/ {2,}/g, ' ').trim();
}
