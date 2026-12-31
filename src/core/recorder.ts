import path from 'node:path';
import { SAMPLE_RATE } from './engine.js';
import type { TrackId } from './meetings.js';
import { WavWriter } from './wav.js';

/** Audio from the capture window. Tracks in one block cover exactly the same moment. */
export type Block = Record<TrackId, Int16Array>;

export interface PartInfo { index: number; originMs: number; offsetMs: number; files: Partial<Record<TrackId, string>> }

export interface Level { durationMs: number; peak: Partial<Record<TrackId, number>>; silentMs: Partial<Record<TrackId, number>> }

export interface RecorderOptions {
  audioDir: string; tracks: TrackId[]; flushMs: number;
  /** Number of the first part to write: above 1 when continuing after a crash. */
  firstPart: number;
  /** Clock time of the first sample of the meeting, when continuing. */
  originMs: number | null;
  /** Length of the recording so far, when continuing. The next part never starts before it. */
  elapsedMs: number;
  onPart(part: PartInfo): void;
}

/** A longer silence between blocks means the computer slept or capture restarted: a new part starts. */
const GAP_MS = 2000;
/** Below this peak a track is treated as silent. A working microphone in a quiet room is louder. */
const SILENCE_PEAK = 0.002;

/** The loudest moment of each track, from 0 to 1. */
export function peaks(block: Block): Record<TrackId, number> {
  const peak = (pcm: Int16Array) => { let top = 0; for (const v of pcm) top = Math.max(top, Math.abs(v)); return top / 32768; };
  return { me: peak(block.me), others: peak(block.others) };
}

/** Writes blocks to disk. Has no other duties, so nothing else can break a recording. */
export class Recorder {
  private files: Partial<Record<TrackId, WavWriter>> = {};
  private part = 0;
  private originMs: number | null;
  private offsetMs = 0;
  private samples = 0;
  private lastBlockMs = -Infinity;
  private lastFlushMs = 0;
  private readonly silent: Partial<Record<TrackId, number>> = {};

  constructor(private readonly options: RecorderOptions) {
    this.originMs = options.originMs;
    this.part = options.firstPart - 1;
    this.offsetMs = options.elapsedMs;
  }

  get durationMs(): number { return this.part ? this.offsetMs + Math.round(this.samples / SAMPLE_RATE * 1000) : 0; }

  write(block: Block, nowMs: number): Level {
    const { tracks } = this.options, length = block[tracks[0]!].length, blockMs = length / SAMPLE_RATE * 1000;
    if (nowMs - this.lastBlockMs > GAP_MS) this.startPart(nowMs - blockMs);
    this.lastBlockMs = nowMs;

    const level: Level = { durationMs: 0, peak: {}, silentMs: {} }, peak = peaks(block);
    for (const track of tracks) {
      this.files[track]!.write(block[track]);
      level.peak[track] = peak[track];
      this.silent[track] = peak[track] < SILENCE_PEAK ? (this.silent[track] ?? 0) + blockMs : 0;
      level.silentMs[track] = this.silent[track]!;
    }
    this.samples += length;
    if (nowMs - this.lastFlushMs >= this.options.flushMs) {
      for (const file of Object.values(this.files)) file.flush();
      this.lastFlushMs = nowMs;
    }
    level.durationMs = this.durationMs;
    return level;
  }

  /** The audio source was replaced: whatever was lost meanwhile is unknown, so the next block starts a new part. */
  interrupt(): void { this.lastBlockMs = -Infinity; }

  close(): void {
    for (const file of Object.values(this.files)) file.close();
    this.files = {};
  }

  private startPart(startMs: number): void {
    // The clock can be set back while recording, so a part never starts before the previous one ended.
    const end = this.durationMs;
    this.close();
    this.originMs ??= startMs;
    this.offsetMs = Math.max(end, Math.round(startMs - this.originMs));
    this.samples = 0;
    this.part++;
    const files: Partial<Record<TrackId, string>> = {};
    for (const track of this.options.tracks) {
      const name = `${track}.${String(this.part).padStart(3, '0')}.wav`;
      this.files[track] = new WavWriter(path.join(this.options.audioDir, name));
      files[track] = `audio/${name}`;
    }
    this.options.onPart({ index: this.part, originMs: this.originMs, offsetMs: this.offsetMs, files });
  }
}
