import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { Recorder, type PartInfo, type RecorderOptions } from '../../src/core/recorder.js';
import { sameSound, WavReader, WavWriter } from '../../src/core/wav.js';
import { temporaryFolder } from '../helpers.js';

const BLOCK = 1600;
const block = (me: number, others = me) => ({ me: new Int16Array(BLOCK).fill(me), others: new Int16Array(BLOCK).fill(others) });

function setup(change: Partial<RecorderOptions> = {}) {
  const audioDir = temporaryFolder(), parts: PartInfo[] = [];
  const recorder = new Recorder({ audioDir, tracks: ['me', 'others'], flushMs: 2000, firstPart: 1, originMs: null, elapsedMs: 0, onPart: (p) => parts.push(p), ...change });
  return { audioDir, parts, recorder };
}
function length(file: string): number { const r = new WavReader(file); r.close(); return r.samples; }

test('starts a new part after a gap, placed at the right time', () => {
  const { recorder, parts, audioDir } = setup();
  for (let i = 1; i <= 10; i++) recorder.write(block(100), i * 100);
  for (let i = 1; i <= 5; i++) recorder.write(block(100), 60_000 + i * 100); // the computer slept for a minute
  expect(parts.map((p) => p.offsetMs)).toEqual([0, 60_000]);
  expect(recorder.durationMs).toBe(60_500);
  recorder.close();
  expect(['me.001', 'others.001', 'me.002', 'others.002'].map((f) => length(path.join(audioDir, `${f}.wav`)) / BLOCK)).toEqual([10, 10, 5, 5]);
});

test('short delays do not split the recording', () => {
  const { recorder, parts } = setup();
  for (const at of [100, 200, 1900, 1950, 2000]) recorder.write(block(1), at);
  expect(parts).toHaveLength(1);
  recorder.close();
});

test('starts a new part when the audio source is replaced, however quickly', () => {
  const { recorder, parts } = setup();
  recorder.write(block(1), 100);
  recorder.interrupt();
  recorder.write(block(1), 900);
  expect(parts.map((p) => p.offsetMs)).toEqual([0, 800]);
  recorder.close();
});

test('continues after the recorder was restarted without touching earlier audio', () => {
  const { recorder, parts, audioDir } = setup({ firstPart: 3, originMs: 1000, elapsedMs: 7000 });
  recorder.write(block(1), 9100);
  recorder.close();
  expect(parts).toMatchObject([{ index: 3, offsetMs: 8000 }]);
  expect(fs.readdirSync(audioDir)).toEqual(['me.003.wav', 'others.003.wav']);
});

test('after a restart, a part never overlaps audio that was already saved', () => {
  const { recorder, parts } = setup({ firstPart: 2, originMs: 1000, elapsedMs: 8400 }); // blocks can arrive in a burst, ahead of the clock
  recorder.write(block(1), 9100);
  recorder.close();
  expect(parts[0]!.offsetMs).toBe(8400);
});

test('a clock set back never makes parts overlap', () => {
  const { recorder, parts } = setup();
  for (let i = 1; i <= 100; i++) recorder.write(block(1), 1e6 + i * 100);
  recorder.write(block(1), 5e5);
  recorder.write(block(1), 5e5 + 9000);
  expect(parts.at(-1)!.offsetMs).toBeGreaterThanOrEqual(10_000);
  recorder.close();
});

test('reports loudness and how long a track has been silent', () => {
  const { recorder } = setup();
  recorder.write(block(16384, 0), 100);
  expect(recorder.write(block(16384, 0), 200)).toMatchObject({ durationMs: 200, peak: { me: 0.5, others: 0 }, silentMs: { me: 0, others: 200 } });
  recorder.close();
});

test('a 4-hour recording keeps both tracks the same length and uses little memory', () => {
  const { recorder, audioDir, parts } = setup();
  const blocks = 4 * 3600 * 10, b = block(1234), before = process.memoryUsage().rss;
  for (let i = 1; i <= blocks; i++) recorder.write(b, i * 100);
  recorder.close();
  expect(parts).toHaveLength(1);
  for (const t of ['me', 'others']) expect(length(path.join(audioDir, `${t}.001.wav`))).toBe(blocks * BLOCK);
  expect((process.memoryUsage().rss - before) / 1e6).toBeLessThan(100);
}, 120_000);

test('a converted copy is only accepted when it has the same length and sound', () => {
  const dir = temporaryFolder();
  const make = (name: string, seconds: number, sound: (t: number) => number) => {
    const file = path.join(dir, name), w = new WavWriter(file);
    w.write(Int16Array.from({ length: seconds * 16000 }, (_, i) => sound(i / 16000) * 32767));
    w.close();
    return file;
  };
  const speech = (t: number) => Math.sin(t * 1500) * (Math.floor(t) % 3 ? 0.4 : 0), original = make('a', 20, speech);
  expect(sameSound(original, make('b', 20, (t) => speech(t) * 0.95))).toBeNull();
  expect(sameSound(original, make('c', 19, speech))).toContain('longer');
  expect(sameSound(original, make('d', 20, () => 0))).toContain('different');
  expect(sameSound(original, make('e', 20, (t) => (t < 12 ? speech(t) : 0)))).toContain('different');
  expect(sameSound(make('f', 5, () => 0), make('g', 5, (t) => Math.sin(t * 900) * 0.0005))).toBeNull(); // both silent
});
