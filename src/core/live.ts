import type { LiveEvent } from './engine.js';
import type { TrackId } from './meetings.js';
import type { RawSegment } from './merge.js';

export interface LiveSnapshot {
  lines: RawSegment[];
  /** Words that may still change. */
  open: Partial<Record<TrackId, { startMs: number; text: string }>>;
  /** Times that were skipped because the computer could not keep up. */
  skipped: { startMs: number; endMs: number }[];
  /** Why live text is not running, or null when it is. */
  problem: string | null;
}

const NEW_LINE_MS = 1500;

/** Collects the live text of both sides into lines. */
export class LiveText {
  readonly lines: RawSegment[] = [];
  readonly skipped: LiveSnapshot['skipped'] = [];
  readonly open: LiveSnapshot['open'] = {};

  /** Event times are in seconds from offsetMs. */
  add(track: TrackId, event: LiveEvent, offsetMs: number): void {
    const startMs = offsetMs + Math.round(event.start * 1000), endMs = offsetMs + Math.round(event.end * 1000), text = event.text.trim();
    if (!event.final) {
      if (text) this.open[track] = { startMs, text };
      else delete this.open[track];
      return;
    }
    delete this.open[track];
    if (!text) return;
    // Settled words can arrive a few at a time. They continue the line unless the sentence ended or someone answered.
    const last = this.lines.at(-1);
    if (last?.track === track && startMs - last.endMs < NEW_LINE_MS && !/[.?!।]$/.test(last.text)) {
      last.text += ` ${text}`;
      last.endMs = Math.max(last.endMs, endMs);
    } else this.lines.push({ track, startMs, endMs, text });
  }

  /** What the window shows. Only the latest lines, because this is sent several times a second. */
  snapshot(problem: string | null, limit = 300): LiveSnapshot {
    return { lines: this.lines.slice(-limit), open: this.open, skipped: this.skipped, problem };
  }
}
