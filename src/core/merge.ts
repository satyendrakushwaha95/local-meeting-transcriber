import { TRACK_LABELS, type TrackId, type TranscriptSegment } from './meetings.js';
import { heard, sameWord, type Heard } from './sound.js';
import { words } from './text.js';

export interface RawSegment { track: TrackId; startMs: number; endMs: number; text: string; doubtful?: boolean; /** Who speaks, counted from 0. */ voice?: number }
export type EchoLevel = 'off' | 'low' | 'medium' | 'high';

/** Share of a "Me" segment's words that must also be heard from the other side, in the same order. */
const ECHO_SHARE = { low: 0.9, medium: 0.75, high: 0.6 };
const ECHO_MIN_WORDS = 4;
const ECHO_SLACK_MS = 1500;

/** Both tracks in time order, with echoes marked (never removed) and suspicious text flagged. */
export function mergeTracks(raw: readonly RawSegment[], echo: EchoLevel, labels: Partial<Record<TrackId, string>> = {}, voices: readonly string[] = []): TranscriptSegment[] {
  const segments = raw.filter((s) => s.text.trim()).toSorted((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((s, i): TranscriptSegment => ({
      id: `s${String(i + 1).padStart(4, '0')}`, track: s.track, speaker: (s.voice === undefined ? undefined : voices[s.voice]) ?? labels[s.track] ?? TRACK_LABELS[s.track],
      startMs: s.startMs, endMs: s.endMs, text: s.text.trim(), echoOf: null, flags: s.doubtful ? ['doubtful'] : [],
    }));
  if (echo !== 'off') {
    const others = segments.filter((s) => s.track === 'others');
    for (const s of segments) if (s.track === 'me') s.echoOf = findEcho(s, others, ECHO_SHARE[echo]);
  }
  return segments;
}

function findEcho(me: TranscriptSegment, others: TranscriptSegment[], share: number): string | null {
  const mine = words(me.text);
  if (mine.length < ECHO_MIN_WORDS) return null; // "yes, that's right" is a reply, not an echo
  const near = others.filter((o) => o.startMs < me.endMs + ECHO_SLACK_MS && o.endMs > me.startMs - ECHO_SLACK_MS);
  if (!near.length || commonInOrder(mine.map(heard), near.flatMap((o) => words(o.text).map(heard))) < share * mine.length) return null;
  const overlap = (o: TranscriptSegment) => Math.min(o.endMs, me.endMs) - Math.max(o.startMs, me.startMs);
  return near.reduce((best, o) => (overlap(o) > overlap(best) ? o : best)).id;
}

/** Length of the longest run of words found in both lists in the same order, not necessarily side by side. */
function commonInOrder(a: Heard[], b: Heard[]): number {
  let row = new Array<number>(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    b.forEach((other, j) => next.push(sameWord(word, other) ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!)));
    row = next;
  }
  return row[b.length]!;
}

/** Speech models sometimes get stuck repeating a phrase. True when a phrase of 1 to 8 words fills 5 or more turns. */
export function isRepetitive(text: string): boolean {
  const w = words(text);
  for (let size = 1; size <= 8; size++) {
    let run = 0;
    for (let i = size; i < w.length; i++) {
      run = w[i] === w[i - size] ? run + 1 : 0;
      if (run >= size * 4) return true;
    }
  }
  return false;
}
