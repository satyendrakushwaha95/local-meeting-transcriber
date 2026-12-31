/** Writes audio to disk and nothing else. Speech code never runs here, so its crashes cannot reach a recording. */
import { SAMPLE_RATE } from '../../core/engine.js';
import { message } from '../../core/files.js';
import type { TrackId } from '../../core/meetings.js';
import type { LiveBlock } from '../live/main.js';
import { Recorder, type Block, type Level, type PartInfo, type RecorderOptions } from '../../core/recorder.js';

export type RecorderCommand = { type: 'start'; options: Omit<RecorderOptions, 'onPart'> } | { type: 'connect' } | { type: 'live'; track: TrackId } | { type: 'stop' };
export type RecorderMessage =
  | { type: 'part'; part: PartInfo }
  | { type: 'level'; level: Level }
  | { type: 'stopped'; durationMs: number }
  | { type: 'error'; message: string };

const post = (m: RecorderMessage) => process.parentPort.postMessage(m);
let recorder: Recorder | undefined;
/** Live text gets a copy of each block after it is on disk. Nothing it does can delay or stop the writing. */
const live = new Map<TrackId, Electron.MessagePortMain>();

function forward(track: TrackId, message: LiveBlock | 'end'): void {
  try { live.get(track)?.postMessage(message); } catch { live.delete(track); }
}

function guard(f: () => void): void {
  try { f(); } catch (e) { post({ type: 'error', message: message(e) }); }
}

const stop = () => guard(() => {
  if (!recorder) return;
  const { durationMs } = recorder;
  try { recorder.close(); } finally { recorder = undefined; }
  post({ type: 'stopped', durationMs });
  for (const track of live.keys()) forward(track, 'end');
});

process.parentPort.on('message', ({ data, ports }) => guard(() => {
  const command = data as RecorderCommand;
  if (command.type === 'start') recorder = new Recorder({ ...command.options, onPart: (part) => post({ type: 'part', part }) });
  if (command.type === 'connect') recorder?.interrupt();
  if (command.type === 'live') { live.set(command.track, ports[0]!); return; }
  if (command.type === 'stop') stop();
  ports[0]?.on('message', ({ data }) => {
    if (data === 'end') stop();
    else guard(() => {
      if (!recorder) return;
      const block = data as Block, level = recorder.write(block, Date.now());
      post({ type: 'level', level });
      const atMs = level.durationMs - Math.round(block.me.length / SAMPLE_RATE * 1000);
      for (const track of live.keys()) forward(track, { pcm: block[track], atMs, sentAt: Date.now() });
    });
  });
  ports[0]?.start();
}));
