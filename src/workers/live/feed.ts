import type { LiveEvent, LiveSession } from '../../core/engine.js';
import { SAMPLE_RATE } from '../../core/engine.js';

export interface LiveBlock { pcm: Int16Array; /** Time in the meeting. */ atMs: number; /** Clock time when it was recorded. */ sentAt: number }

/** Live text further behind than this is of little use, so it jumps forward. The final transcript has everything. */
const TOO_LATE_MS = 10_000, CAUGHT_UP_MS = 500;
/** A jump in meeting time means a new part of the recording began. */
const JUMP_MS = 300;

/** Feeds blocks to a live session, starting a new session after a gap and skipping sound when it falls behind. */
export class LiveFeed {
  private session: LiveSession | undefined;
  private offsetMs = 0;
  private endMs = 0;
  private skipFrom: number | null = null;

  constructor(
    private readonly open: () => LiveSession, private readonly text: (offsetMs: number, events: LiveEvent[]) => void,
    private readonly skipped: (startMs: number, endMs: number) => void) {}

  push({ pcm, atMs, sentAt }: LiveBlock, now: number): void {
    const late = now - sentAt;
    if (this.skipFrom === null && late > TOO_LATE_MS) this.skipFrom = atMs;
    if (this.skipFrom !== null) {
      if (late > CAUGHT_UP_MS) return;
      const from = this.skipFrom;
      this.skipFrom = null;
      this.finish();
      this.skipped(from, atMs);
    }
    if (this.session && Math.abs(atMs - this.endMs) > JUMP_MS) this.finish();
    if (!this.session) { this.session = this.open(); this.offsetMs = atMs; }
    const events = this.session.push(Float32Array.from(pcm, (v) => v / 32768));
    this.endMs = atMs + pcm.length / SAMPLE_RATE * 1000;
    if (events.length) this.text(this.offsetMs, events);
  }

  finish(): void {
    const { session } = this;
    this.session = undefined;
    if (!session) return;
    // The last unsettled words become final, so an empty event clears them from the window.
    this.text(this.offsetMs, [...session.finish(), { final: false, text: '', start: 0, end: 0 }]);
  }
}
