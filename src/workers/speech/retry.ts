import { SAMPLE_RATE, type Segment, type SpeechEngine } from '../../core/engine.js';
import { isRepetitive } from '../../core/merge.js';
import { splitLong } from '../../core/pieces.js';
import { words } from '../../core/text.js';

const MIN_SECONDS = 4, MIN_WORDS_PER_SECOND = 0.5, HALVINGS = 2;

/**
 * Transcribes one piece. In loud noise a large model sometimes gives up on a whole piece and returns a word or two,
 * or repeats itself. Shorter pieces usually get past the bad moment, so a doubtful result is tried again in halves.
 */
export async function transcribeCarefully(engine: SpeechEngine, audio: Float32Array, language: string, halvings = HALVINGS): Promise<{ segments: Segment[]; doubtful: boolean }> {
  const whole = await engine.transcribe(audio, language);
  if (!isDoubtful(whole, audio)) return { segments: whole, doubtful: false };
  if (!halvings) return { segments: whole, doubtful: true };

  const halves: Segment[] = [], later = <T extends { start: number; end: number }>(s: T, by: number): T => ({ ...s, start: s.start + by, end: s.end + by });
  for (const { start, end } of splitLong([{ start: 0, end: audio.length }], Math.ceil(audio.length * 0.65), (from, to) => audio.subarray(from, to))) {
    const { segments } = await transcribeCarefully(engine, audio.slice(start, end), language, halvings - 1);
    halves.push(...segments.map((s) => { const by = start / SAMPLE_RATE; return { ...later(s, by), ...(s.words ? { words: s.words.map((w) => later(w, by)) } : {}) }; }));
  }
  const count = (segments: Segment[]) => (isRepetitive(text(segments)) ? 0 : words(text(segments)).length);
  const best = count(halves) > count(whole) ? halves : whole;
  return { segments: best, doubtful: isDoubtful(best, audio) };
}

const text = (segments: Segment[]) => segments.map((s) => s.text).join(' ');

function isDoubtful(segments: Segment[], audio: Float32Array): boolean {
  const seconds = audio.length / SAMPLE_RATE;
  return isRepetitive(text(segments)) || (seconds >= MIN_SECONDS && words(text(segments)).length < seconds * MIN_WORDS_PER_SECOND);
}
