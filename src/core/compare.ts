import type { TrackId, TranscriptSegment } from './meetings.js';
import { heard, sameWord } from './sound.js';
import { words } from './text.js';

export interface Run { text: string; changed: boolean }
export interface CompareRow { startMs: number; track: TrackId; speaker: string; left: Run[]; right: Run[]; changed: boolean }

/** More word pairs than this in one row would take too long to compare, so the whole row counts as changed. */
const MAX_PAIRS = 4_000_000;

/** Two versions side by side. Lines of one speaker that overlap in time share a row, however each version was cut. */
export function compareTranscripts(left: readonly TranscriptSegment[], right: readonly TranscriptSegment[]): CompareRow[] {
  const all = [...left.map((s) => ({ s, side: 0 })), ...right.map((s) => ({ s, side: 1 }))].filter(({ s }) => !s.echoOf).sort((a, b) => a.s.startMs - b.s.startMs);
  const rows: { track: TrackId; speaker: string; startMs: number; endMs: number; sides: [string[], string[]] }[] = [];
  for (const { s, side } of all) {
    let row = rows.findLast((r) => r.track === s.track);
    if (!row || s.startMs >= row.endMs) rows.push(row = { track: s.track, speaker: s.speaker, startMs: s.startMs, endMs: s.endMs, sides: [[], []] });
    row.endMs = Math.max(row.endMs, s.endMs);
    row.sides[side]!.push(...s.text.split(/\s+/).filter(Boolean));
  }
  return rows.map(({ track, speaker, startMs, sides: [l, r] }) => {
    const [a, b] = difference(l, r);
    return { track, speaker, startMs, left: a, right: b, changed: [...a, ...b].some((run) => run.changed) };
  });
}

/** Marks the words that are only on one side. Capitals, punctuation and the script of a word do not count as differences. */
export function difference(left: string[], right: string[]): [Run[], Run[]] {
  const a = left.map((w) => heard(words(w).join(' '))), b = right.map((w) => heard(words(w).join(' ')));
  const keepA = a.map((w) => !w.word), keepB = b.map((w) => !w.word); // pure punctuation is never a change
  if (a.length * b.length <= MAX_PAIRS) {
    const width = b.length + 1, length = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
      length[i * width + j] = sameWord(a[i]!, b[j]!) ? length[(i + 1) * width + j + 1]! + 1 : Math.max(length[(i + 1) * width + j]!, length[i * width + j + 1]!);
    }
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (sameWord(a[i]!, b[j]!)) keepA[i++] = keepB[j++] = true;
      else if (length[(i + 1) * width + j]! >= length[i * width + j + 1]!) i++;
      else j++;
    }
  }
  return [runs(left, keepA), runs(right, keepB)];
}

function runs(all: string[], keep: boolean[]): Run[] {
  const out: Run[] = [];
  all.forEach((text, i) => {
    const last = out.at(-1), changed = !keep[i];
    if (last?.changed === changed) last.text += ` ${text}`;
    else out.push({ text, changed });
  });
  return out;
}
