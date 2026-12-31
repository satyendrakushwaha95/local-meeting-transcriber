import path from 'node:path';
import { SAMPLE_RATE } from '../../core/engine.js';
import type { SpeechMessage, TranscribeJob } from '../../core/job.js';
import type { TrackId } from '../../core/meetings.js';
import { joinSpans, padPieces, splitLong, type Span } from '../../core/pieces.js';
import { mixedTrack, shareWords, type Turn } from '../../core/voices.js';
import { WavReader } from '../../core/wav.js';
import { loadEngine } from './load.js';
import { transcribeCarefully } from './retry.js';
import { detectSpeech } from './vad.js';
import { findSpeakers } from './voices.js';

const KNOWS_WORDS = new Set(['tinyasr']);

/** Transcribes a whole meeting: find speech, cut it into pieces, transcribe each piece and report it at once. */
export async function transcribeMeeting(job: TranscribeJob, post: (m: SpeechMessage) => void): Promise<void> {
  const seconds = (since: number) => (performance.now() - since) / 1000;
  const vad = { model: path.join(job.modelDir, job.model.files['vad']!), threshold: job.speechThreshold, pauseSeconds: job.pauseSeconds, maxSeconds: job.maxPieceSeconds - 1 };
  const readers: WavReader[] = [];
  try {
    let began = performance.now();
    const maxSamples = job.maxPieceSeconds * SAMPLE_RATE;
    let audioSeconds = 0, speechSeconds = 0;
    const plan: (Span & { track: TrackId; audio: WavReader; offsetMs: number; turns: Turn[] | null })[] = [];
    const parts = job.parts.map(({ files, offsetMs }) => ({ offsetMs, tracks: (Object.entries(files) as [TrackId, string][]).map(([track, file]) => {
        const audio = new WavReader(file);
        readers.push(audio);
        return { track, audio, turns: null as Turn[] | null, spans: splitLong(detectSpeech(audio, vad), maxSamples, (from, to) => audio.read(from, to)) };
      }) }));
    const detectSeconds = seconds(began);
    let speakerSeconds = 0, names: (string | null)[] = [];

    if (job.speakers) {
      began = performance.now();
      const mixed = parts.map(({ tracks }) => { const track = mixedTrack(tracks.map((t) => t.track)); return tracks.find((t) => t.track === track)!; });
      const found = findSpeakers(mixed, job.speakers, job.threads, (done, total) => post({ type: 'speakers', done, total }));
      names = found.names;
      // Cutting at every change of speaker makes the text of short answers worse, above all in mixed Hindi and English.
      // It is only needed for models that do not say when each word was spoken.
      mixed.forEach((t, i) => { if (KNOWS_WORDS.has(job.model.architecture)) t.turns = found.turns[i]!; else t.spans = found.turns[i]!; });
      speakerSeconds = seconds(began);
    }
    for (const { offsetMs, tracks } of parts) {
      audioSeconds += Math.max(0, ...tracks.map((t) => t.audio.samples)) / SAMPLE_RATE;
      for (const { track, audio, spans, turns } of tracks) {
        const others = tracks.filter((t) => t.track !== track).flatMap((t) => t.spans);
        for (const piece of padPieces(joinSpans(spans, others, { maxSamples }), audio.samples)) {
          plan.push({ ...piece, track, audio, offsetMs, turns });
          speechSeconds += (piece.end - piece.start) / SAMPLE_RATE;
        }
      }
    }
    plan.sort((a, b) => a.offsetMs - b.offsetMs || a.start - b.start);
    post({ type: 'plan', pieces: plan.length });

    const done = new Map(job.done.map((p) => [p.key, p]));
    began = performance.now();
    const engine = await loadEngine(job.model, job.modelDir, job.threads);
    const loadSeconds = seconds(began);
    began = performance.now();
    for (const { track, audio, offsetMs, start, end, voice, turns } of plan) {
      const key = `${track}:${offsetMs}:${start}-${end}`;
      let segments = done.get(key)?.segments;
      if (!segments) {
        const at = (seconds: number) => offsetMs + Math.round((start / SAMPLE_RATE + seconds) * 1000);
        const result = await transcribeCarefully(engine, audio.read(start, end), job.language);
        segments = result.segments.flatMap((s) => (turns ? shareWords(s, turns, start) : [{ ...s, ...(voice === undefined ? {} : { voice }) }])).map((s) => ({ track, startMs: at(s.start), endMs: at(s.end), text: s.text, ...(s.voice === undefined ? {} : { voice: s.voice }), ...(result.doubtful ? { doubtful: true } : {}) }));
      }
      post({ type: 'piece', piece: { key, segments } });
    }
    post({ type: 'finished', names, stats: { speechSeconds, audioSeconds, detectSeconds, speakerSeconds, loadSeconds, transcribeSeconds: seconds(began), peakMemoryMb: process.resourceUsage().maxRSS / 1024 } });
  } finally { for (const r of readers) r.close(); }
}
