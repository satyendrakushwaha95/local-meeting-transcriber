import * as sherpa from 'sherpa-onnx-node';
import { SAMPLE_RATE } from '../../core/engine.js';
import type { Span } from '../../core/pieces.js';
import type { WavReader } from '../../core/wav.js';

export interface VadOptions { model: string; threshold: number; pauseSeconds: number; maxSeconds: number }

const WINDOW = 512, CHUNK = WINDOW * 300;

/** Finds speech with Silero, reading the file a few seconds at a time. */
export function detectSpeech(audio: WavReader, options: VadOptions): Span[] {
  const vad = new sherpa.Vad({
    sileroVad: {
      model: options.model, threshold: options.threshold, minSpeechDuration: 0.2, minSilenceDuration: options.pauseSeconds,
      maxSpeechDuration: options.maxSeconds, windowSize: WINDOW,
    },
    sampleRate: SAMPLE_RATE, numThreads: 1, provider: 'cpu', debug: 0,
  }, 60);
  const spans: Span[] = [];
  const drain = () => {
    for (; !vad.isEmpty(); vad.pop()) {
      const { start, samples } = vad.front(false); // Electron does not allow external buffers
      spans.push({ start, end: start + samples.length });
    }
  };
  for (let at = 0; at < audio.samples; at += CHUNK) {
    const chunk = audio.read(at, at + CHUNK);
    for (let i = 0; i + WINDOW <= chunk.length; i += WINDOW) vad.acceptWaveform(chunk.subarray(i, i + WINDOW));
    drain();
  }
  vad.flush();
  drain();
  return spans;
}
