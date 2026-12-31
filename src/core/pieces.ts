import { SAMPLE_RATE } from './engine.js';

/** A stretch of speech, in samples. */
export interface Span { start: number; end: number; /** Who speaks, if that is known. */ voice?: number }

export interface JoinOptions { maxSamples: number }

const BREATH = 0.8 * SAMPLE_RATE, PAUSE = 2 * SAMPLE_RATE;
const LEAD = 0.4 * SAMPLE_RATE, TAIL = 0.2 * SAMPLE_RATE;

/**
 * Joins neighbouring speech into pieces for the model: longer pieces give it more context. A pause in which the
 * other side speaks is kept as a cut, so question and answer stay in the right order.
 */
export function joinSpans(spans: readonly Span[], others: readonly Span[], { maxSamples }: JoinOptions): Span[] {
  const pieces: Span[] = [];
  for (const span of spans) {
    const last = pieces.at(-1);
    const gap = last ? span.start - last.end : Infinity;
    const answered = () => others.some((o) => o.start < span.start && o.end > last!.end);
    if (last && last.voice === span.voice && span.end - last.start <= maxSamples && (gap < BREATH || (gap < PAUSE && !answered()))) last.end = span.end;
    else pieces.push({ ...span });
  }
  return pieces;
}

/** Widens each piece into the pause beside it, because quiet first and last sounds fall outside detected speech. */
export function padPieces(pieces: readonly Span[], totalSamples: number): Span[] {
  return pieces.map((p, i) => ({
    ...p,
    start: Math.max(pieces[i - 1]?.end ?? 0, p.start - LEAD),
    end: Math.min(pieces[i + 1]?.start ?? totalSamples, p.end + TAIL),
  }));
}

const STEP = SAMPLE_RATE / 10;

/** Cuts speech that runs past the limit without a pause, at the quietest moment in the second half of each piece. */
export function splitLong(spans: readonly Span[], maxSamples: number, read: (from: number, to: number) => Float32Array): Span[] {
  return spans.flatMap((span) => {
    const out: Span[] = [];
    let { start } = span;
    while (span.end - start > maxSamples) {
      const from = start + Math.floor(maxSamples / 2), audio = read(from, start + maxSamples);
      let quietest = Infinity, cut = start + maxSamples;
      for (let i = 0; i + STEP <= audio.length; i += STEP) {
        const energy = audio.subarray(i, i + STEP).reduce((sum, v) => sum + v * v, 0);
        if (energy < quietest) { quietest = energy; cut = from + i + STEP / 2; }
      }
      out.push({ start, end: cut });
      start = cut;
    }
    return [...out, { start, end: span.end }];
  });
}
