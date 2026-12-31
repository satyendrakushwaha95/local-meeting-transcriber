import { SAMPLE_RATE, type Segment } from './engine.js';
import type { TrackId } from './meetings.js';
import type { Span } from './pieces.js';

/** A short stretch of speech and what its voice is like. The vector has length 1. */
export interface Window extends Span { vector: Float32Array }
export interface KnownVoice { name: string; vector: readonly number[] }

/** Found by testing real and computer voices (docs/DESIGN.md, section 3.6). */
const WINDOW = 1.5 * SAMPLE_RATE, STEP = 0.75 * SAMPLE_RATE;
const ALIKE = 0.35;
/** Voices heard for less than this belong to the most similar other voice: they are usually noise or laughter. */
const LEAST_SECONDS = 4, LEAST_SHARE = 0.03, LEAST_AT_MOST = 20;
/** More windows than this are first grouped in blocks, because comparing all of them would need too much memory. */
const BLOCK = 1500, ALIKE_IN_BLOCK = 0.5;
/** A remembered voice must be this similar, and clearly more similar than any other remembered voice. */
const SAME_PERSON = 0.6, CLEARLY = 0.1;

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!; return sum; };

/** Windows that overlap by half. A short span is one window. */
export function windowsOf(span: Span): Span[] {
  if (span.end - span.start <= WINDOW) return [{ start: span.start, end: span.end }];
  const out: Span[] = [];
  let start = span.start;
  for (; start + WINDOW < span.end; start += STEP) out.push({ start, end: start + WINDOW });
  return [...out, { start: span.end - WINDOW, end: span.end }];
}

/** The typical voice of some windows, with length 1. */
export function average(vectors: readonly ArrayLike<number>[]): number[] {
  const sum = new Float64Array(vectors[0]!.length);
  for (const v of vectors) for (let i = 0; i < sum.length; i++) sum[i]! += v[i]!;
  const length = Math.hypot(...sum) || 1;
  return Array.from(sum, (x) => x / length);
}

interface Group { sum: Float32Array; size: number; seconds: number; members: number[] }

/**
 * Joins the two most similar groups again and again (average linkage). Without a count it stops when no two are alike.
 * With a count it stops at the last moment when that many voices were heard long enough.
 */
function link(items: readonly Group[], alike: number, count?: { people: number; seconds: number }): Group[] {
  const n = items.length, sim = new Float32Array(n * n), alive = new Uint8Array(n).fill(1), size = items.map((g) => g.size), nearest = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) sim[i * n + j] = sim[j * n + i] = dot(items[i]!.sum, items[j]!.sum) / (size[i]! * size[j]!);
  const find = (i: number) => { let best = -1; for (let j = 0; j < n; j++) if (j !== i && alive[j] && (best < 0 || sim[i * n + j]! > sim[i * n + best]!)) best = j; nearest[i] = best; };
  for (let i = 0; i < n; i++) find(i);
  const joins: [number, number][] = [], seconds = items.map((g) => g.seconds);
  let keep = 0, most = 0;
  for (let left = n; left > 1; left--) {
    let p = -1;
    for (let i = 0; i < n; i++) if (alive[i] && (p < 0 || sim[i * n + nearest[i]!]! > sim[p * n + nearest[p]!]!)) p = i;
    const q = nearest[p]!;
    if (!count && sim[p * n + q]! < alike) break;
    for (let k = 0; k < n; k++) if (alive[k] && k !== p && k !== q) sim[p * n + k] = sim[k * n + p] = (sim[p * n + k]! * size[p]! + sim[q * n + k]! * size[q]!) / (size[p]! + size[q]!);
    size[p]! += size[q]!; seconds[p]! += seconds[q]!; alive[q] = 0;
    joins.push([p, q]);
    for (let k = 0; k < n; k++) if (alive[k] && (k === p || nearest[k] === p || nearest[k] === q || sim[k * n + p]! > sim[k * n + nearest[k]!]!)) find(k);
    const people = count ? Math.min(count.people, seconds.filter((s, i) => alive[i] && s >= count.seconds).length) : 0;
    if (people >= most) { most = people; keep = joins.length; }
  }
  const groups = new Map(items.map((g, i) => [i, { ...g, sum: g.sum.slice(), members: [...g.members] }]));
  for (const [p, q] of joins.slice(0, keep)) {
    const a = groups.get(p)!, b = groups.get(q)!;
    for (let i = 0; i < a.sum.length; i++) a.sum[i]! += b.sum[i]!;
    a.size += b.size; a.seconds += b.seconds; a.members.push(...b.members);
    groups.delete(q);
  }
  return [...groups.values()];
}

/** Which windows are the same voice: a number for each window, counting from 0 in order of first appearance. */
export function groupVoices(windows: readonly Window[], people?: number): number[] {
  if (!windows.length) return [];
  let groups: Group[] = windows.map((w, i) => ({ sum: w.vector, size: 1, seconds: Math.min(STEP, w.end - w.start) / SAMPLE_RATE, members: [i] }));
  const total = groups.reduce((sum, g) => sum + g.seconds, 0), least = Math.max(LEAST_SECONDS, Math.min(LEAST_AT_MOST, total * LEAST_SHARE));
  while (groups.length > BLOCK) {
    const blocks = Array.from({ length: Math.ceil(groups.length / BLOCK) }, (_, i) => groups.slice(i * BLOCK, (i + 1) * BLOCK)), next = blocks.flatMap((b) => link(b, ALIKE_IN_BLOCK));
    if (next.length > groups.length * 0.8) { groups = next.sort((a, b) => b.seconds - a.seconds).slice(0, BLOCK); break; } // what is left over goes to the nearest voice below
    groups = next;
  }
  groups = link(groups, ALIKE, people ? { people, seconds: least } : undefined).sort((a, b) => b.seconds - a.seconds);
  const long = groups.filter((g) => g.seconds >= least).slice(0, people), voices = (long.length ? long : groups.slice(0, 1)).map((g) => average(g.members.map((i) => windows[i]!.vector)));
  const order = new Map<number, number>();
  return windows.map((w) => {
    let best = 0;
    voices.forEach((v, i) => { if (dot(v, w.vector) > dot(voices[best]!, w.vector)) best = i; });
    if (!order.has(best)) order.set(best, order.size);
    return order.get(best)!;
  });
}

export interface Turn extends Span { voice: number }

/** Cuts one span of speech where the voice changes. A single window between two of another voice is taken as a mistake. */
export function turnsOf(span: Span, windows: readonly Span[], voices: readonly number[], quietest: (from: number, to: number) => number = (from, to) => (from + to) / 2): Turn[] {
  const smooth = voices.map((v, i) => (i > 0 && i < voices.length - 1 && voices[i - 1] === voices[i + 1] ? voices[i - 1]! : v));
  const turns: Turn[] = [];
  windows.forEach((w, i) => {
    const last = turns.at(-1), voice = smooth[i]!;
    if (last?.voice === voice) { last.end = w.end; return; }
    const start = last ? Math.round(quietest(w.start, windows[i - 1]!.end)) : span.start;
    if (last) last.end = start;
    turns.push({ start, end: w.end, voice });
  });
  if (turns.length) turns.at(-1)!.end = span.end;
  return turns;
}

/** The voice that is heard longest during a line. */
export function voiceAt(turns: readonly Turn[], start: number, end: number): number | undefined {
  const heard = new Map<number, number>();
  for (const t of turns) { const shared = Math.min(t.end, end) - Math.max(t.start, start); if (shared > 0) heard.set(t.voice, (heard.get(t.voice) ?? 0) + shared); }
  return [...heard].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * Divides a sentence between the people who said its words. Word times are not exact, so a single word at either side
 * of a change stays with its neighbours. Times are in samples from the start of the piece, which starts at "from".
 */
export function shareWords(segment: Segment, turns: readonly Turn[], from: number): (Segment & { voice?: number })[] {
  const near = turns.filter((t) => t.start < from + segment.end * SAMPLE_RATE + SAMPLE_RATE && t.end > from + segment.start * SAMPLE_RATE - SAMPLE_RATE);
  const { words = [segment], ...whole } = segment;
  const runs: { voice: number | undefined; words: Segment[] }[] = [];
  for (const w of words) {
    const start = from + w.start * SAMPLE_RATE, end = Math.max(start + 1, from + w.end * SAMPLE_RATE), middle = (start + end) / 2, gap = (t: Turn) => Math.max(t.start - middle, middle - t.end, 0);
    const voice = voiceAt(near, start, end) ?? near.toSorted((a, b) => gap(a) - gap(b))[0]?.voice;
    if (runs.length && runs.at(-1)!.voice === voice) runs.at(-1)!.words.push(w); else runs.push({ voice, words: [w] });
  }
  for (let i = 0; i < runs.length && runs.length > 1;) {
    if (runs[i]!.words.length > 1) { i++; continue; }
    const [lone] = runs.splice(i, 1), before = runs[i - 1], after = runs[i];
    if (before && after && before.voice === after.voice) { before.words.push(...lone!.words, ...after.words); runs.splice(i, 1); }
    else if (before) before.words.push(...lone!.words);
    else after!.words.unshift(...lone!.words);
  }
  const named = (voice: number | undefined) => (voice === undefined ? {} : { voice });
  return runs.length === 1 ? [{ ...whole, ...named(runs[0]!.voice) }]
    : runs.map((r) => ({ start: r.words[0]!.start, end: r.words.at(-1)!.end, text: r.words.map((w) => w.text).join(' '), ...named(r.voice) }));
}

/** Names of remembered voices for the voices of a meeting. Each name is given once, to the voice that fits best. */
export function recognise(voices: readonly (readonly number[])[], known: readonly KnownVoice[]): (string | null)[] {
  const names: (string | null)[] = voices.map(() => null), used = new Set<string>();
  const fits = voices.flatMap((v, voice) => {
    const all = known.filter((k) => k.vector.length === v.length).map((k) => ({ voice, name: k.name, fit: dot(v, k.vector) })).sort((a, b) => b.fit - a.fit);
    return all[0] && all[0].fit >= SAME_PERSON && all[0].fit - (all[1]?.fit ?? -1) >= CLEARLY ? [all[0]] : [];
  }).sort((a, b) => b.fit - a.fit);
  for (const f of fits) if (!used.has(f.name)) { names[f.voice] = f.name; used.add(f.name); }
  return names;
}

/** What the lines of each voice are called. A meeting with one unknown voice needs no number. */
export function speakerLabels(names: readonly (string | null)[], alone: string): string[] {
  let n = 0;
  return names.length === 1 && !names[0] ? [alone] : names.map((name) => name ?? `Speaker ${++n}`);
}

/** The other side is a mix of everyone else. A recording of a room has only one track, which holds everyone. */
export const mixedTrack = (tracks: readonly TrackId[]): TrackId | undefined => (tracks.includes('others') ? 'others' : tracks[0]);
