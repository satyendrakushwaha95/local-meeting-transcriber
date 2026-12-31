import { app, ipcMain, MessageChannelMain, powerMonitor, powerSaveBlocker, utilityProcess, type BrowserWindow, type IpcMainEvent, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { LevelEvent, Notice } from '../core/api.js';
import type { ModelEntry } from '../core/catalogue.js';
import { corrector } from '../core/corrections.js';
import { message } from '../core/files.js';
import type { MeetingStore, TrackId } from '../core/meetings.js';
import { mergeTracks } from '../core/merge.js';
import type { PartInfo } from '../core/recorder.js';
import type { Profile, Settings } from '../core/settings.js';
import type { RecorderCommand, RecorderMessage } from '../workers/recorder/main.js';
import { captureWindow, explain, startCapture } from './capture.js';
import { Live } from './live.js';

const dist = (...p: string[]) => path.join(app.getAppPath(), 'dist', ...p);
const LOW_DISK = 5e9, NO_DISK = 1e9;
const MAX_RESTARTS = 5;
/** Audio arrives ten times a second. This long without any means capture has hung. */
const HUNG_MS = 5000, START_TIMEOUT_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RecordingEvents {
  level(level: LevelEvent): void;
  live(): void;
  notice(level: Notice['level'], text: string): void;
  /** The recording ended on its own, after a serious problem or a full disk. */
  ended(meetingId: string): void;
}

export interface RecordingOptions {
  title: string; profile: Profile;
  /** Model for live text, or null for none. */
  live: { model: ModelEntry; modelDir: string; lowPower: boolean } | null;
}

export function freeBytes(dir: string): number {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
}

/** One recording, from start to stop. Restarts the capture window or the recorder if either fails. */
export class Recording {
  private recorder: UtilityProcess | undefined;
  private window: BrowserWindow | undefined;
  private lastPart: PartInfo | undefined;
  private durationMs = 0;
  private restarts = 0;
  private stopping: Promise<void> | undefined;
  private onStopped: ((problem?: string) => void) | undefined;
  private awake = 0;
  private diskTimer: NodeJS.Timeout | undefined;
  private hungTimer: NodeJS.Timeout | undefined;
  private lastLevelAt = 0;
  private startingCapture = false;
  private lowDiskShown = false;
  readonly live: Live | null;

  private constructor(
    private readonly store: MeetingStore, private readonly settings: Settings, private readonly events: RecordingEvents,
    readonly meetingId: string, readonly title: string, private readonly tracks: TrackId[], live: RecordingOptions['live'], private readonly language: string) {
    this.live = live && new Live(tracks, { ...live, language, onChange: () => events.live(), onProblem: (text) => events.notice('warning', text) });
  }

  static async start(store: MeetingStore, settings: Settings, { title, profile, live }: RecordingOptions, events: RecordingEvents): Promise<Recording> {
    fs.mkdirSync(store.root, { recursive: true });
    if (freeBytes(store.root) < NO_DISK) throw new Error('There is less than 1 GB of free disk space, so recording cannot start');
    const tracks: TrackId[] = settings.systemSound ? ['me', 'others'] : ['me'];
    const meeting = store.create({ title, language: profile.language, profile: profile.id, tracks: tracks.map((id) => ({ id })) });
    const recording = new Recording(store, settings, events, meeting.id, title, tracks, live, profile.language);
    try {
      await recording.begin();
      return recording;
    } catch (e) {
      const folder = store.folder(meeting.id);
      recording.release();
      if (!recording.lastPart) fs.rmSync(folder, { recursive: true, force: true }); // created moments ago and holds no audio
      throw new Error(explain(e));
    }
  }

  private async begin(): Promise<void> {
    this.awake = powerSaveBlocker.start('prevent-app-suspension');
    ipcMain.on('capture', this.onCapture);
    powerMonitor.on('resume', this.onWake);
    this.startRecorder();
    await this.startCapture();
    this.diskTimer = setInterval(() => this.checkDisk(), 10_000);
    this.hungTimer = setInterval(() => { if (!this.startingCapture && Date.now() - this.lastLevelAt > HUNG_MS) void this.captureFailed(); }, 1000);
  }

  private startRecorder(): void {
    const recorder = this.recorder = utilityProcess.fork(dist('workers/recorder/main.js'), [], { serviceName: 'Recorder' });
    recorder.on('message', (m: RecorderMessage) => this.onRecorder(m));
    recorder.on('exit', () => { if (this.recorder === recorder && !this.stopping) this.recorderFailed(); });
    recorder.postMessage({ type: 'start', options: {
      audioDir: path.join(this.store.folder(this.meetingId), 'audio'), tracks: this.tracks, flushMs: this.settings.flushSeconds * 1000,
      firstPart: (this.lastPart?.index ?? 0) + 1, originMs: this.lastPart?.originMs ?? null, elapsedMs: this.durationMs,
    } } satisfies RecorderCommand);
    this.live?.connect(recorder);
  }

  private async startCapture(): Promise<void> {
    this.startingCapture = true;
    try {
      await Promise.race([this.openCapture(), sleep(START_TIMEOUT_MS).then(() => { throw new Error('The audio devices did not respond'); })]);
    } finally {
      this.startingCapture = false;
      this.lastLevelAt = Date.now();
    }
  }

  private async openCapture(): Promise<void> {
    const window = this.window = captureWindow();
    window.webContents.on('render-process-gone', () => { if (this.window === window && !this.stopping) void this.captureFailed(); });
    await startCapture(window, this.settings, () => this.connect());
  }

  /** Gives the capture window a direct line to the recorder. Needed again after either one restarts. */
  private connect(): void {
    const { port1, port2 } = new MessageChannelMain();
    this.recorder!.postMessage({ type: 'connect' } satisfies RecorderCommand, [port2]);
    this.window!.webContents.postMessage('port', null, [port1]);
  }

  private onRecorder(m: RecorderMessage): void {
    switch (m.type) {
      case 'level': this.lastLevelAt = Date.now(); this.durationMs = m.level.durationMs; this.events.level(m.level); break;
      case 'part':
        try { this.addPart(m.part); } catch (e) { void this.endEarly(`The recording stopped because the meeting could not be saved: ${message(e)}`); }
        break;
      case 'stopped': this.durationMs = m.durationMs; this.onStopped?.(); break;
      case 'error':
        if (this.onStopped) this.onStopped(m.message);
        else void this.endEarly(`The recording stopped because the audio could not be saved: ${m.message}`);
    }
  }

  /** Written at once, so a crash later still leaves a complete list of audio files. */
  private addPart(part: PartInfo): void {
    const meeting = this.store.get(this.meetingId), before = this.durationMs;
    this.lastPart = part;
    this.store.update(this.meetingId, {
      tracks: meeting.tracks.map((t) => ({ ...t, parts: [...t.parts, { file: part.files[t.id]!, offsetMs: part.offsetMs }] })),
      gaps: part.index > 1 ? [...meeting.gaps, { startMs: Math.min(before, part.offsetMs), endMs: part.offsetMs }] : meeting.gaps,
    });
    if (part.index > 1) this.events.notice('warning', `Recording was interrupted for ${Math.max(1, Math.round((part.offsetMs - before) / 1000))} s and has continued.`);
  }

  private readonly onCapture = (e: IpcMainEvent, kind: unknown, reason: unknown) => {
    if (e.sender !== this.window?.webContents || (kind !== 'microphone' && kind !== 'system')) return;
    if (reason === 'fallback') this.events.notice('warning', `The microphone "${this.settings.microphone}" was not found, so the default microphone is in use.`);
    else void this.reopen(kind);
  };

  /** Devices often stop working after sleep without saying so. The recorder has already noted the gap. */
  private readonly onWake = () => { void this.reopen('microphone'); if (this.settings.systemSound) void this.reopen('system'); };

  /** A device was unplugged or the default changed. The other track keeps recording meanwhile. */
  private async reopen(kind: 'microphone' | 'system'): Promise<void> {
    const name = kind === 'microphone' ? 'microphone' : 'computer sound', window = this.window;
    for (let attempt = 0; !this.stopping && this.window === window; attempt++, await sleep(2000)) {
      try {
        const label = await window!.webContents.executeJavaScript(`openSource(${JSON.stringify(kind)})`, true) as string;
        this.events.notice('info', `Recording continues with ${kind === 'microphone' ? `the microphone "${label}"` : 'the new sound output'}.`);
        return;
      } catch (e) {
        if (attempt === 0) this.events.notice('error', `The ${name} was lost and is being retried: ${explain(e)}`);
      }
    }
  }

  private recorderFailed(): void {
    if (++this.restarts > MAX_RESTARTS) { void this.endEarly('The recording stopped because the recorder kept failing. The audio so far is saved.'); return; }
    this.startRecorder();
    this.connect();
  }

  private async captureFailed(): Promise<void> {
    this.window?.destroy();
    try {
      if (++this.restarts > MAX_RESTARTS) throw new Error('it kept failing');
      await this.startCapture();
    } catch (e) { void this.endEarly(`The recording stopped because audio capture failed: ${explain(e)}. The audio so far is saved.`); }
  }

  private checkDisk(): void {
    let free: number;
    try { free = freeBytes(this.store.root); } catch { return; }
    if (free < NO_DISK) void this.endEarly('The recording was stopped and saved because the disk is almost full.');
    else if (free < LOW_DISK && !this.lowDiskShown) {
      this.lowDiskShown = true;
      this.events.notice('warning', `Only ${(free / 1e9).toFixed(1)} GB of disk space is left. Recording stops at 1 GB.`);
    }
  }

  private async endEarly(reason: string): Promise<void> {
    if (this.stopping) return;
    this.events.notice('error', reason);
    await this.stop().catch(() => undefined);
    this.events.ended(this.meetingId);
  }

  stop(): Promise<void> { return this.stopping ??= this.finish(); }

  private async finish(): Promise<void> {
    const stopped = new Promise<string | undefined>((resolve) => { this.onStopped = resolve; });
    try {
      // Normally capture sends its last block and an end mark. If it no longer answers, the recorder is told directly.
      const askCapture = async () => { try { await this.window?.webContents.executeJavaScript('stopCapture()'); } catch { /* the window is gone */ } };
      await Promise.race([askCapture(), sleep(2000)]);
      const early = await Promise.race([stopped.then((problem) => ({ problem })), sleep(1500).then(() => undefined)]);
      if (!early) try { this.recorder?.postMessage({ type: 'stop' } satisfies RecorderCommand); } catch { /* already gone; repaired below */ }
      const result = early ?? await Promise.race([stopped.then((problem) => ({ problem })), sleep(3000).then(() => undefined)]);
      if (result && !result.problem) this.store.update(this.meetingId, { status: this.durationMs ? 'recorded' : 'needs-attention', error: this.durationMs ? null : 'No audio was recorded', durationMs: this.durationMs });
      else { this.recorder?.kill(); this.store.recover(); }
      await this.saveLive();
    } finally { this.release(); }
  }

  /** The audio is safe by now, so a problem here only costs the live text. */
  private async saveLive(): Promise<void> {
    if (!this.live) return;
    try {
      await this.live.finish();
      const { text, model } = this.live, { echoRemoval, corrections } = this.settings, correct = corrector(corrections);
      if (!text.lines.length) return;
      const transcript = this.store.addTranscript(this.meetingId, {
        kind: 'live', model: { id: model.id, name: model.name, licence: model.licence.spdx, runtime: model.runtime },
        settings: { language: this.language, echoRemoval }, segments: mergeTracks(text.lines, echoRemoval).map((s) => ({ ...s, text: correct(s.text) })),
      });
      this.store.update(this.meetingId, { activeTranscript: transcript.id });
    } catch (e) { this.events.notice('warning', `The live text could not be saved: ${message(e)}`); }
  }

  private release(): void {
    this.live?.stop();
    clearInterval(this.diskTimer);
    clearInterval(this.hungTimer);
    powerMonitor.off('resume', this.onWake);
    ipcMain.off('capture', this.onCapture);
    if (this.awake) powerSaveBlocker.stop(this.awake);
    this.awake = 0;
    this.window?.destroy();
    this.recorder?.kill();
    this.window = this.recorder = undefined;
    this.stopping ??= Promise.resolve();
  }
}
