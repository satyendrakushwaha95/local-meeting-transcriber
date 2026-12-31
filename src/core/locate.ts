import type { TranscriptSegment } from './meetings.js';
import { heard, sameWord } from './sound.js';

const split = (text: string) => (text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(heard);

/** The sentences of a rewritten passage, each with the original line it most likely comes from, so a click can play it. */
export function sentences(text: string, sources: readonly TranscriptSegment[]): { text: string; source: TranscriptSegment | undefined }[] {
  const parts = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].map((s) => s.segment);
  if (sources.length < 2) return parts.map((t) => ({ text: t, source: sources[0] }));
  const lines = sources.map((s) => split(s.text)), sizes = lines.map((l) => Math.max(1, l.length)), total = sizes.reduce((a, b) => a + b, 0);
  let before = 0;
  return parts.map((t) => {
    const said = split(t), at = (before + t.length / 2) / text.length;
    before += t.length;
    let best = 0, bestScore = -Infinity, passed = 0;
    lines.forEach((line, i) => {
      // Shared words decide. With none, as after a translation, the position in the passage does.
      const shared = said.filter((w) => line.some((o) => sameWord(w, o))).length / Math.max(1, said.length);
      const score = shared - Math.abs((passed + sizes[i]! / 2) / total - at) * 0.3;
      passed += sizes[i]!;
      if (score > bestScore) { best = i; bestScore = score; }
    });
    return { text: t, source: sources[best] };
  });
}
