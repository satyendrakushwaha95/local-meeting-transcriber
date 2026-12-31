import path from 'node:path';
import * as sherpa from 'sherpa-onnx-node';
import { SAMPLE_RATE } from '../../core/engine.js';
import type { SpeakerModel, SpeechMessage, VoiceTask } from '../../core/job.js';
import type { Span } from '../../core/pieces.js';
import { average, groupVoices, recognise, turnsOf, voiceAt, windowsOf, type Turn, type Window } from '../../core/voices.js';
import { WavReader } from '../../core/wav.js';
import { detectSpeech } from './vad.js';

/** Turns a stretch of speech into numbers that are alike for the same person. */
class VoiceModel {
  private readonly model: sherpa.SpeakerEmbeddingExtractor;

  constructor({ dir, model }: SpeakerModel, threads: number) {
    this.model = new sherpa.SpeakerEmbeddingExtractor({ model: path.join(dir, model.files['model']!), numThreads: threads, provider: 'cpu', debug: 0 });
  }

  vector(samples: Float32Array): Float32Array {
    const stream = this.model.createStream();
    stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    stream.inputFinished();
    return Float32Array.from(average([this.model.compute(stream, false)])); // Electron does not allow external buffers
  }
}

export interface PartSpeech { audio: WavReader; spans: Span[] }
export interface Speakers { /** Turns for each part. */ turns: Turn[][]; names: (string | null)[] }

/** Finds out who speaks when. Voices are compared across all parts of the recording. */
export function findSpeakers(parts: readonly PartSpeech[], model: SpeakerModel, threads: number, onProgress: (done: number, total: number) => void): Speakers {
  const voice = new VoiceModel(model, threads);
  const plan = parts.flatMap(({ audio, spans }, part) => spans.map((span) => ({ part, audio, span, at: windowsOf(span) })));
  const total = plan.reduce((sum, p) => sum + p.at.length, 0), windows: Window[] = [];
  for (const { audio, at } of plan) {
    for (const w of at) windows.push({ ...w, vector: voice.vector(audio.read(w.start, w.end)) });
    onProgress(windows.length, total);
  }
  const voices = groupVoices(windows, model.people), turns: Turn[][] = parts.map(() => []);
  let next = 0;
  for (const { part, audio, span, at } of plan) turns[part]!.push(...turnsOf(span, at, voices.slice(next, next += at.length), (from, to) => quietest(audio, from, to)));
  const known = Array.from({ length: Math.max(-1, ...voices) + 1 }, (_, n) => average(windows.filter((_w, i) => voices[i] === n).map((w) => w.vector)));
  return { turns, names: recognise(known, model.known) };
}

const STEP = SAMPLE_RATE / 20;

function quietest(audio: WavReader, from: number, to: number): number {
  const samples = audio.read(from, to);
  let best = Infinity, at = (from + to) / 2;
  for (let i = 0; i + STEP <= samples.length; i += STEP) {
    const energy = samples.subarray(i, i + STEP).reduce((sum, v) => sum + v * v, 0);
    if (energy < best) { best = energy; at = from + i + STEP / 2; }
  }
  return at;
}

/** Work on voices alone: who says each line of an existing transcript, or what one person sounds like. */
export function voiceTask(job: VoiceTask, post: (m: SpeechMessage) => void): void {
  const readers = job.parts.map((p) => new WavReader(p.file));
  try {
    const samples = (ms: number) => Math.round(ms / 1000 * SAMPLE_RATE);
    if (job.task === 'voiceprint') {
      const model = new VoiceModel(job.speakers, job.threads);
      const vectors = job.lines.flatMap(({ startMs, endMs }) => {
        const part = job.parts.findLastIndex((p) => p.offsetMs <= startMs), offset = job.parts[part]?.offsetMs ?? 0;
        return part < 0 ? [] : windowsOf({ start: samples(startMs - offset), end: Math.min(readers[part]!.samples, samples(endMs - offset)) }).filter((w) => w.end - w.start >= SAMPLE_RATE / 2).map((w) => model.vector(readers[part]!.read(w.start, w.end)));
      });
      if (!vectors.length) throw new Error('this person does not speak long enough');
      post({ type: 'voiceprint', vector: average(vectors) });
      return;
    }
    const vad = { model: path.join(job.speakers.dir, job.speakers.model.files['vad']!), threshold: job.speechThreshold, pauseSeconds: job.pauseSeconds, maxSeconds: job.maxPieceSeconds - 1 };
    const { turns, names } = findSpeakers(readers.map((audio) => ({ audio, spans: detectSpeech(audio, vad) })), job.speakers, job.threads, (done, total) => post({ type: 'speakers', done, total }));
    const all = turns.flatMap((t, i) => t.map((x) => ({ voice: x.voice, start: x.start + samples(job.parts[i]!.offsetMs), end: x.end + samples(job.parts[i]!.offsetMs) })));
    post({ type: 'labels', voices: job.lines.map((l) => voiceAt(all, samples(l.startMs), samples(l.endMs)) ?? null), names });
  } finally { for (const r of readers) r.close(); }
}
