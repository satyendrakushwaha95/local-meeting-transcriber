import { app, MessageChannelMain, utilityProcess, type UtilityProcess } from 'electron';
import os from 'node:os';
import path from 'node:path';
import type { ModelEntry } from '../core/catalogue.js';
import { LiveText, type LiveSnapshot } from '../core/live.js';
import type { TrackId } from '../core/meetings.js';
import type { LiveMessage, LiveStart } from '../workers/live/main.js';
import type { RecorderCommand } from '../workers/recorder/main.js';

export interface LiveOptions extends LiveStart { onChange(): void; onProblem(text: string): void }

const MAX_RESTARTS = 3, FINISH_MS = 5000;

/** Live text for one recording. Everything here may fail without touching the recording itself. */
export class Live {
  readonly text = new LiveText();
  private readonly workers = new Map<TrackId, UtilityProcess>();
  private readonly done = new Set<TrackId>();
  private onDone: (() => void) | undefined;
  private recorder: UtilityProcess | undefined;
  private restarts = 0;
  private stopped = false;
  private problem: string | null = null;

  constructor(private readonly tracks: TrackId[], private readonly options: LiveOptions) {}

  get model(): ModelEntry { return this.options.model; }
  get snapshot(): LiveSnapshot { return this.text.snapshot(this.problem); }

  /** Called when the recorder starts, and again if it had to be restarted. */
  connect(recorder: UtilityProcess): void {
    this.recorder = recorder;
    for (const track of this.tracks) this.start(track);
  }

  private start(track: TrackId): void {
    if (this.stopped) return;
    this.workers.get(track)?.kill();
    const worker = utilityProcess.fork(path.join(app.getAppPath(), 'dist/workers/live/main.js'), [], { serviceName: `Live ${track}` });
    this.workers.set(track, worker);
    this.done.delete(track);
    const { onChange, onProblem, ...start } = this.options, { port1, port2 } = new MessageChannelMain();
    worker.on('spawn', () => { try { os.setPriority(worker.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* only affects speed */ } });
    worker.on('message', (m: LiveMessage) => {
      if (this.workers.get(track) !== worker) return;
      if (m.type === 'text') { for (const e of m.events) this.text.add(track, e, m.offsetMs); onChange(); }
      if (m.type === 'skipped') { this.text.skipped.push({ startMs: m.startMs, endMs: m.endMs }); onChange(); }
      if (m.type === 'finished') { this.done.add(track); this.onDone?.(); }
      if (m.type === 'error') { console.error(`Live text (${track}): ${m.message}`); worker.kill(); }
    });
    worker.on('exit', () => {
      if (this.workers.get(track) !== worker || this.stopped) return;
      delete this.text.open[track];
      if (++this.restarts <= MAX_RESTARTS) { this.start(track); return; }
      this.problem = 'Live text stopped working. The recording continues, and the full transcript is made afterwards.';
      onProblem(this.problem);
      this.stop();
    });
    worker.postMessage(start satisfies LiveStart, [port1]);
    this.recorder?.postMessage({ type: 'live', track } satisfies RecorderCommand, [port2]);
  }

  /** Waits for the last words after the recorder has stopped. */
  async finish(): Promise<void> {
    const all = () => this.stopped || this.tracks.every((t) => this.done.has(t));
    if (!all()) await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, FINISH_MS);
      this.onDone = () => { if (all()) { clearTimeout(timer); resolve(); } };
    });
    this.stop();
  }

  stop(): void {
    this.stopped = true;
    for (const worker of this.workers.values()) worker.kill();
    this.workers.clear();
  }
}
