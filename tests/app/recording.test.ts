/** Records this computer's sound and its real microphone, into a temporary folder that is deleted. Plays speech aloud. */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { Transcript } from '../../src/core/meetings.js';
import { wordErrorRate, words } from '../../src/core/text.js';
import { WavReader } from '../../src/core/wav.js';
import { fixture } from '../helpers.js';
import { app, crash, kill, menu, only, open, page, play, processId, savedSettings, seconds, settings, shot, store, until } from './harness.js';

/**
 * Lines under "Me" that contain played speech. The real microphone is used, so people in the room may be heard too:
 * their words are not a failure, and are never printed.
 */
function playedAsMe(t: Transcript, script: string): number {
  const played = ` ${words(fs.readFileSync(fixture(script), 'utf8')).join(' ')} `;
  return t.segments.filter((s) => s.track === 'me' && !s.echoOf).filter(({ text }) => { const w = words(text); return w.some((_, i) => i + 3 <= w.length && played.includes(` ${w.slice(i, i + 3).join(' ')} `)); }).length;
}

test('records a call, transcribes it, switches version, renames and exports', async () => {
  settings({ consentReminder: true, audioFormat: 'wav' });
  await open();
  await shot('1-empty');
  await page.getByLabel('Meeting name').fill('Release plan');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.getByRole('button', { name: 'Stop recording' }).waitFor();
  play(fixture('meeting-short-en.wav'));
  await page.waitForTimeout(20_000);
  await page.locator('.transcript.live li.others').first().waitFor();
  await shot('2-recording');
  await page.waitForTimeout(26_000);
  await page.getByRole('button', { name: 'Stop recording' }).click();

  const done = await until('the transcript', () => { const m = only(); return m.status === 'ready' && m; });
  expect(done.title).toBe('Release plan');
  expect(seconds(done, 0)).toBe(seconds(done, 1));
  expect(done.durationMs / 1000).toBeCloseTo(seconds(done, 0), 1);
  const versions = store().transcripts(done.id), transcript = versions.find((t) => t.kind === 'final'), live = versions.find((t) => t.kind === 'live');
  const text = transcript!.segments.filter((s) => s.track === 'others').map((s) => s.text).join(' ');
  expect(wordErrorRate(fs.readFileSync(fixture('meeting-short-en.txt'), 'utf8'), text)).toBeLessThan(0.05);
  const heard = live!.segments.filter((s) => s.track === 'others').map((s) => s.text).join(' '), liveErrors = wordErrorRate(fs.readFileSync(fixture('meeting-short-en.txt'), 'utf8'), heard);
  console.log(`live text: ${(liveErrors * 100).toFixed(1)}% errors`);
  expect(liveErrors).toBeLessThan(0.08);
  // The speakers are on and another program is speaking: none of it may appear as "Me".
  expect(playedAsMe(transcript!, 'meeting-short-en.txt')).toBe(0);
  await page.getByText('rounding problem').first().waitFor();

  // A second model adds a version and keeps the first.
  await menu('Model').selectOption({ label: 'Qwen3-ASR 0.6B' });
  await page.getByRole('button', { name: 'Transcribe again' }).click();
  await until('the second version', () => store().transcripts(done.id).length === 3 && only().status === 'ready');
  await menu('Version').selectOption(transcript!.id);
  await until('the first version to be active', () => only().activeTranscript === transcript!.id);
  await shot('3-transcript');

  await page.getByLabel('Meeting title').fill('Release plan, final');
  await page.keyboard.press('Enter');
  await until('the new name', () => only().title === 'Release plan, final');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByText('Saved as release-plan.md').waitFor();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByText('Saved as release-plan-2.md').waitFor();
  expect(fs.readFileSync(path.join(store().folder(done.id), 'exports/release-plan.md'), 'utf8')).toContain('# Release plan, final');

  await page.getByRole('button', { name: 'Models' }).click();
  await shot('4-models');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Processor threads').fill('99');
  await page.keyboard.press('Enter');
  await until('the setting', () => savedSettings().threads === 32);
  await shot('5-settings');
});

test('keeps the audio when the whole app is killed, and offers it at the next start', async () => {
  settings({});
  await open();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.timer')?.textContent === '00:08', undefined, { timeout: 30_000 });
  const shown = 8;
  kill();
  await open();
  await page.getByText('The audio was saved').waitFor();
  const m = only();
  expect(m).toMatchObject({ status: 'recorded', recovered: true });
  expect(m.durationMs / 1000).toBeGreaterThanOrEqual(shown);
  expect(seconds(m, 0)).toBeCloseTo(m.durationMs / 1000, 2);
});

test('keeps recording when the recorder or the capture window crashes or hangs', async () => {
  settings({ autoTranscribe: false });
  await open();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.timer')?.textContent === '00:03', undefined, { timeout: 30_000 });
  crash((await processId('Recorder'))[0]!);
  await until('a second part', () => only().tracks[0]!.parts.length === 2);
  await page.waitForTimeout(3000);
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('capture'))!.webContents.forcefullyCrashRenderer(); });
  await until('a third part', () => only().tracks[0]!.parts.length === 3);
  await page.waitForTimeout(3000);
  // Capture hangs without crashing: nobody reports it, so the app must notice that audio stopped arriving.
  await app.evaluate(({ BrowserWindow }) => { void BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('capture'))!.webContents.executeJavaScript('for (;;);'); });
  await until('a fourth part', () => only().tracks[0]!.parts.length === 4);
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const m = await until('the end', () => { const m = only(); return m.status === 'recorded' && m; });
  const lengths = m.tracks[0]!.parts.map((_, i) => seconds(m, 0, i));
  expect(lengths.every((l) => l > 1)).toBe(true);
  expect(m.gaps).toHaveLength(3);
  const lost = m.durationMs / 1000 - lengths.reduce((a, b) => a + b);
  console.log(`parts ${lengths.map((l) => l.toFixed(1)).join(', ')} s; ${lost.toFixed(1)} s lost in two crashes and a hang`);
  expect(lost).toBeGreaterThanOrEqual(-0.01);
  expect(lost).toBeLessThan(12);
});

test('switches to the new device when a headset is plugged in or a microphone is lost', async () => {
  settings({ autoTranscribe: false });
  await open();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording' }).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('capture'))!.webContents.executeJavaScript(`{
    const real = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => (await real()).map((d) => d.deviceId === 'default' ? { kind: d.kind, deviceId: 'default', label: 'Headset' } : d);
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
  }`));
  await page.getByText('Recording continues with the microphone').waitFor();
  await page.getByText('Recording continues with the new sound output').waitFor();
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume'); }); // as after sleep
  await page.waitForTimeout(1500);
  play(fixture('meeting-short-en.wav'));
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const m = await until('the end', () => { const m = only(); return m.status === 'recorded' && m; });
  expect(m.tracks[0]!.parts).toHaveLength(1);
  const r = new WavReader(path.join(store().folder(m.id), m.tracks[1]!.parts[0]!.file)), end = r.read(r.samples - 48000, r.samples);
  r.close();
  expect(end.reduce((a, v) => Math.max(a, Math.abs(v)), 0)).toBeGreaterThan(0.02);
});

const liveIds = async () => [...await processId('Live me'), ...await processId('Live others')];

test('a crash of live text costs nothing but live text, and live text is kept when nothing else exists', async () => {
  settings({ autoTranscribe: false });
  await open();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording' }).waitFor();
  const first = await (async () => { for (;;) { const ids = await liveIds(); if (ids.length === 2) return ids; await page.waitForTimeout(200); } })();
  play(fixture('meeting-short-en.wav'));
  await page.waitForTimeout(9000);
  for (const pid of first) crash(pid);
  await page.waitForTimeout(16_000);
  expect((await liveIds()).filter((p) => !first.includes(p))).toHaveLength(2);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const m = await until('the end', () => { const m = only(); return m.status === 'recorded' && m.activeTranscript && m; });
  expect(m.tracks[0]!.parts).toHaveLength(1);
  expect(m.gaps).toEqual([]);
  expect(seconds(m, 1)).toBeCloseTo(m.durationMs / 1000, 1);
  const { kind, segments } = store().transcript(m.id, m.activeTranscript!)!, crashed = segments.filter((s) => s.track === 'others');
  expect(kind).toBe('live');
  expect(crashed.some((s) => s.startMs < 9000) && crashed.some((s) => s.startMs > 14_000)).toBe(true);
  await page.getByText('Live text only').waitFor();
});

test('records a mixed Hindi and English call with live text', async () => {
  settings({ profile: 'hindi', audioFormat: 'wav' });
  await open();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording' }).waitFor();
  await page.waitForTimeout(1500);
  play(fixture('meeting-short-mixed.wav'));
  await page.waitForTimeout(25_000);
  await shot('12-recording-mixed');
  await page.waitForTimeout(25_000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const m = await until('the transcript', () => { const m = only(); return m.status === 'ready' && m; });
  const rate = Object.fromEntries(store().transcripts(m.id).map((t) => [t.kind, wordErrorRate(fs.readFileSync(fixture('meeting-short-mixed.txt'), 'utf8'), t.segments.filter((s) => s.track === 'others').map((s) => s.text).join(' '), true)]));
  console.log(`mixed speech: live ${(rate['live']! * 100).toFixed(1)}%, final ${(rate['final']! * 100).toFixed(1)}% errors`);
  expect(rate['live']).toBeLessThan(0.25);
  expect(rate['final']).toBeLessThan(0.25);
  expect(playedAsMe(store().transcript(m.id, m.activeTranscript!)!, 'meeting-short-mixed.txt')).toBe(0);
});
