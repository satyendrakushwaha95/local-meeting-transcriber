import type { ModelEntry } from './catalogue.js';
import type { TrackId } from './meetings.js';
import type { RawSegment } from './merge.js';
import type { KnownVoice } from './voices.js';

/** How to tell speakers apart. */
export interface SpeakerModel {
  model: ModelEntry;
  dir: string;
  /** Remembered voices. */
  known: KnownVoice[];
  /** How many people speak, if you said so. */
  people?: number;
}

/** Work on the voices of one track, without transcribing. */
export interface VoiceTask {
  task: 'speakers' | 'voiceprint';
  speakers: SpeakerModel;
  threads: number;
  pauseSeconds: number;
  maxPieceSeconds: number;
  speechThreshold: number;
  parts: { offsetMs: number; file: string }[];
  lines: { startMs: number; endMs: number }[];
}

export interface TranscribeJob {
  model: ModelEntry;
  modelDir: string;
  language: string;
  threads: number;
  pauseSeconds: number;
  maxPieceSeconds: number;
  /** 0 to 1. Lower finds more speech in noise, and more noise that is not speech. */
  speechThreshold: number;
  /** The tracks of one part share a clock and are listed together. */
  parts: { offsetMs: number; files: Partial<Record<TrackId, string>> }[];
  /** Null leaves the track names as they are. */
  speakers: SpeakerModel | null;
  /** Pieces finished before an interruption. */
  done: Piece[];
}

export interface Piece { key: string; segments: RawSegment[] }

export type SpeechMessage =
  | { type: 'plan'; pieces: number }
  | { type: 'piece'; piece: Piece }
  | { type: 'speakers'; done: number; total: number }
  | { type: 'finished'; stats: JobStats; /** Names of the voices, or null for unknown ones. Empty if speakers were not told apart. */ names: (string | null)[] }
  | { type: 'labels'; voices: (number | null)[]; names: (string | null)[] }
  | { type: 'voiceprint'; vector: number[] }
  | { type: 'error'; message: string };

export interface JobStats { speakerSeconds: number; speechSeconds: number; audioSeconds: number; loadSeconds: number; detectSeconds: number; transcribeSeconds: number; peakMemoryMb: number }
