/** Turns the sound of one track into text while the meeting runs. One process per track, so both sides can talk at once. */
import type { ModelEntry } from '../../core/catalogue.js';
import { SAMPLE_RATE, type LiveEvent, type LiveSession } from '../../core/engine.js';
import { message } from '../../core/files.js';
import { LiveFeed, type LiveBlock } from './feed.js';
import { loadEngine } from '../speech/load.js';

export type { LiveBlock } from './feed.js';
export interface LiveStart { model: ModelEntry; modelDir: string; language: string; lowPower: boolean }
export type LiveMessage =
  | { type: 'ready' }
  | { type: 'text'; offsetMs: number; events: LiveEvent[] }
  | { type: 'skipped'; startMs: number; endMs: number }
  | { type: 'finished' }
  | { type: 'error'; message: string };

const post = (m: LiveMessage) => process.parentPort.postMessage(m);
const fail = (e: unknown) => post({ type: 'error', message: message(e) });

process.parentPort.on('message', ({ data, ports: [port] }) => void (async () => {
  const { model, modelDir, language, lowPower } = data as LiveStart;
  const engine = await loadEngine(model, modelDir, 1);
  if (!engine.openLive) throw new Error(`${model.name} cannot transcribe live`);
  const open = (): LiveSession => engine.openLive!(language, lowPower);
  // The first run is slow while the code is being compiled, so it happens before the meeting's sound arrives.
  const warm = open();
  warm.push(new Float32Array(SAMPLE_RATE));
  warm.finish();
  const feed = new LiveFeed(open, (offsetMs, events) => post({ type: 'text', offsetMs, events }), (startMs, endMs) => post({ type: 'skipped', startMs, endMs }));
  port!.on('message', ({ data }) => {
    try {
      if (data === 'end') { feed.finish(); post({ type: 'finished' }); } else feed.push(data as LiveBlock, Date.now());
    } catch (e) { fail(e); }
  });
  port!.start();
  post({ type: 'ready' });
})().catch(fail));
