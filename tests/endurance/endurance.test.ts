/**
 * Very long meetings in the real app. Set APP_EXE to test the packed app. The recording uses an artificial microphone
 * that plays a prepared file, and leaves the computer's sound off, so nothing that is said or played here is recorded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { wordErrorRate } from '../../src/core/text.js';
import { WavReader, WavWriter } from '../../src/core/wav.js';
import { fixture } from '../helpers.js';
import { app, audioFiles, data, drawn, only, open, page, seconds, settings, store, until } from '../app/harness.js';

const HOURS = Number(process.env['HOURS'] ?? 4), MINUTES = Number(process.env['MINUTES'] ?? 240), RATE = 16_000;
const samples = (name: string) => { const r = new WavReader(fixture(name)), pcm = Int16Array.from(r.read(0, r.samples), (v) => v * 32767); r.close(); return pcm; };

/** Memory of each part of the app in MB, every few seconds. */
let timer: NodeJS.Timeout | undefined;
const memory: { at: number; parts: Record<string, number> }[] = [];
function watch(): void {
  memory.length = 0;
  const start = Date.now();
  timer = setInterval(() => void app.evaluate(({ app }) => app.getAppMetrics().map((m) => [m.name ?? m.serviceName ?? m.type, m.memory.privateBytes ?? m.memory.workingSetSize] as const)).then((all) => {
    const parts: Record<string, number> = {};
    for (const [name, kb] of all) parts[name] = Math.round((parts[name] ?? 0) + kb / 1024);
    memory.push({ at: Math.round((Date.now() - start) / 1000), parts });
  }).catch(() => undefined), 5000);
}
const total = (m: (typeof memory)[number]) => Object.values(m.parts).reduce((a, b) => a + b, 0);
const line = (label: string, m: (typeof memory)[number]) => console.log(`${label} ${m.at} s: ${total(m)} MB ${JSON.stringify(m.parts)}`);
afterEach(() => clearInterval(timer));

test(`transcribes, converts, shows and searches a ${HOURS}-hour meeting`, { timeout: 5_400_000 }, async () => {
  settings({ profile: 'low-power' });
  const s = store(), m = s.create({ title: 'Long day', language: 'en', profile: 'low-power', tracks: [{ id: 'me' }, { id: 'others' }] }), folder = s.folder(m.id);
  // The two sides take turns with the same talk.
  const talk = samples('meeting-en.wav'), silence = new Int16Array(talk.length), turns = Math.round(HOURS * 3600 * RATE / talk.length);
  for (const [track, first] of [['me', 0], ['others', 1]] as const) {
    const file = new WavWriter(path.join(folder, `audio/${track}.001.wav`));
    for (let i = 0; i < turns; i++) file.write(i % 2 === first ? talk : silence);
    file.close();
  }
  const durationMs = Math.round(turns * talk.length / RATE * 1000);
  s.update(m.id, { status: 'recorded', durationMs, tracks: m.tracks.map((t) => ({ ...t, parts: [{ file: `audio/${t.id}.001.wav`, offsetMs: 0 }] })) });
  await open();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)));
  watch();
  let started = Date.now();
  await page.getByRole('button', { name: /^Long day/ }).click();
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await until('the transcript', () => store().transcripts(m.id).length === 1, 3_600_000);
  console.log(`${HOURS} hours transcribed in ${((Date.now() - started) / 60_000).toFixed(1)} minutes`);
  started = Date.now();
  await until('the smaller audio', () => !store().get(m.id).shrinkAudio, 1_800_000);
  console.log(`converted in ${((Date.now() - started) / 60_000).toFixed(1)} minutes`);
  expect(audioFiles(m)).toEqual(['me.001.opus', 'others.001.opus']);
  line('highest memory', memory.reduce((a, b) => (total(b) > total(a) ? b : a)));

  const t = store().transcripts(m.id)[0]!, script = fs.readFileSync(fixture('meeting-en.txt'), 'utf8');
  const rate = wordErrorRate(Array(4).fill(script).join(' '), t.segments.filter((x) => x.startMs >= durationMs - 4 * talk.length / 16).map((x) => x.text).join(' '));
  console.log(`${t.segments.length} lines, ${(rate * 100).toFixed(1)}% word errors in the last four turns`);
  expect(rate).toBeLessThan(0.1); // times and tracks still fit at the very end
  // Both sides are the same two voices, so the other side has at most two speakers, from the first minute to the last.
  const names = [...new Set(t.segments.filter((x) => x.track === 'others').map((x) => x.speaker))];
  console.log(`speakers: ${names.join(', ')}`);
  expect(names.length).toBeLessThanOrEqual(2);
  expect(t.segments.at(-1)!.endMs).toBeGreaterThan(durationMs - 10_000);

  const timed = async (what: string, limit: number, run: () => Promise<unknown>) => { const at = Date.now(); await run(); const ms = Date.now() - at; console.log(`${what}: ${ms} ms`); expect(ms, what).toBeLessThan(limit); };
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await timed('open the meeting', 3000, async () => { await page.getByRole('button', { name: /^Long day/ }).click(); await page.locator('.transcript li').nth(t.segments.length - 1).waitFor({ state: 'attached' }); });
  await timed('jump to the end', 3000, async () => { await page.locator('.transcript li').last().locator('.time').click(); await page.locator('.transcript li.current').waitFor(); });
  await page.getByRole('button', { name: 'Pause' }).click();
  await timed('search', 3000, async () => { await page.getByLabel('Search all meetings').fill(t.segments.at(-1)!.text.split(' ').slice(0, 3).join(' ')); await page.locator('.hit').first().waitFor(); });
  await page.getByLabel('Search all meetings').fill('');
  const lines = await page.locator('.transcript li').count(), editing = await drawn('Edit', '.transcript li textarea', lines);
  console.log(`start editing ${lines} lines: ${editing} ms`);
  expect(editing).toBeLessThan(2500);
});

test(`records for ${MINUTES} minutes with live text`, { timeout: MINUTES * 60_000 + 1_800_000 }, async () => {
  settings({ profile: 'hindi', systemSound: false, audioFormat: 'wav', autoTranscribe: false, echoCancellation: false });
  const talk = samples('meeting-mixed.wav');
  await open('--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fixture('meeting-mixed.wav')}`);
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording' }).waitFor();
  const started = Date.now();
  watch();
  // As in real use, the window is hidden for most of the meeting.
  await page.waitForTimeout(30_000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/ui/'))!.close());
  while (Date.now() - started < MINUTES * 60_000) await new Promise((r) => setTimeout(r, 1000));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/ui/'))!.show());
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const took = (Date.now() - started) / 1000, m = await until('the end', () => { const m = only(); return m.status === 'recorded' && m; });
  const at = (minute: number) => memory.find((x) => x.at >= minute * 60) ?? memory.at(-1)!;
  for (const minute of [2, MINUTES / 4, MINUTES / 2, MINUTES * 0.75, MINUTES - 0.2]) line(`minute ${Math.round(minute)},`, at(minute));
  const live = await until('the live text', () => store().transcripts(m.id)[0]), parts = m.tracks[0]!.parts.length;
  console.log(`clock ${took.toFixed(1)} s, recorded ${(m.durationMs / 1000).toFixed(1)} s in ${parts} part(s), ${m.gaps.length} gaps, ${live.segments.length} live lines, last at ${Math.round(live.segments.at(-1)!.endMs / 1000)} s`);
  expect(Math.abs(m.durationMs / 1000 - took)).toBeLessThan(3);
  expect(seconds(m, 0)).toBeCloseTo(m.durationMs / 1000, 0);
  expect([parts, m.gaps.length]).toEqual([1, 0]);
  expect(live.segments.at(-1)!.endMs).toBeGreaterThan(m.durationMs - talk.length / 16);
  expect(total(at(MINUTES - 0.2)) - total(at(2))).toBeLessThan(150);
});
