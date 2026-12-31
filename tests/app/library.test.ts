/** Everything after a recording. Makes no sound except for a moment of playback. */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { wordErrorRate } from '../../src/core/text.js';
import { fixture } from '../helpers.js';
import { addMeeting, app, audioFiles, crash, data, drawn, kill, menu, only, open as openApp, page, processId, savedSettings, seconds, settings, shot, store, until } from './harness.js';

/** The recording tests run at the same time and would hear this app. */
const open = async () => { await openApp(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true))); };
const choose = (file: string) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as unknown as typeof dialog.showOpenDialog; }, file);

test('imports a file, makes its audio smaller, then plays, searches, edits, compares and exports it', async () => {
  settings({ corrections: [{ from: 'rounding problem', to: 'rounding defect' }] });
  fs.mkdirSync(data, { recursive: true });
  const source = path.join(data, 'Weekly sync.wav');
  fs.copyFileSync(fixture('meeting-short-en.wav'), source);
  await open();
  await choose(source);
  await page.getByRole('button', { name: /Import a recording/ }).click();
  const done = await until('the smaller audio', () => { const m = only(); return m.status === 'ready' && !m.shrinkAudio && m; });
  expect(done).toMatchObject({ title: 'Weekly sync', tracks: [{ id: 'others', label: 'Speaker', parts: [{ file: 'audio/others.001.opus' }] }] });
  expect(audioFiles(done)).toEqual(['others.001.opus']);
  expect(fs.existsSync(source)).toBe(true);
  const final = store().transcripts(done.id)[0]!;
  expect([...new Set(final.segments.map((s) => s.speaker))]).toEqual(['Speaker 1', 'Speaker 2']);
  await page.getByText('rounding defect').first().waitFor();

  // Plays from a clicked line, marks the current line and moves on.
  const line = final.segments[1]!;
  await page.locator(`[data-id="${line.id}"] button.time`).click();
  await page.locator(`[data-id="${line.id}"].current`).waitFor();
  await page.getByLabel('Speed').selectOption('2');
  await page.waitForFunction((id) => { const now = document.querySelector('.current'); return now && now.getAttribute('data-id') !== id; }, line.id, { timeout: 30_000 });
  await shot('6-playing');
  await page.getByRole('button', { name: 'Pause' }).click();
  expect(await page.locator('.notice.error').count()).toBe(0);

  // Edits become a new version. A draft survives leaving the page.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator(`[data-id="${line.id}"] textarea`).fill('We agreed on the zebra budget.');
  await page.locator(`[data-id="${final.segments[0]!.id}"] textarea`).fill('');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Weekly sync/ }).click();
  await shot('7-editing');
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await until('the edited version', () => only().activeTranscript !== final.id);
  const edited = store().transcript(done.id, only().activeTranscript!)!;
  expect(edited).toMatchObject({ kind: 'edited', basedOn: final.id });
  expect(edited.segments).toHaveLength(final.segments.length - 1);
  expect(store().transcript(done.id, final.id)).toEqual(final);

  await menu('Compare with').selectOption(final.id);
  await page.locator('.compare mark', { hasText: 'zebra' }).waitFor();
  await shot('8-compare');
  await menu('Compare with').selectOption('');

  await page.getByRole('button', { name: 'Models' }).click();
  await page.getByLabel('Search all meetings').fill('zebra bud');
  await page.locator('.hit').click();
  await page.locator('.found', { hasText: 'zebra' }).waitFor();
  await shot('9-search');
  await page.getByLabel('Search all meetings').fill('');

  await menu('Export as').selectOption('srt');
  await until('the format', () => savedSettings().exportFormat === 'srt');
  await page.waitForTimeout(500); // until the window has it too
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByText('Saved as weekly-sync.srt').waitFor();
  expect(fs.readFileSync(path.join(store().folder(done.id), 'exports/weekly-sync.srt'), 'utf8')).toMatch(/^1\r?\n00:00:\d\d,\d{3} --> /);

  // The small file can be transcribed again.
  await menu('Model').selectOption({ label: 'Qwen3-ASR 0.6B' });
  await page.getByRole('button', { name: 'Transcribe again' }).click();
  const again = await until('the third version', () => only().status === 'ready' && store().transcripts(done.id).find((t) => t.kind === 'final' && t.id !== final.id));
  expect(wordErrorRate(fs.readFileSync(fixture('meeting-short-en.txt'), 'utf8').replace(/rounding problem/g, 'rounding defect'), again.segments.map((s) => s.text).join(' '))).toBeLessThan(0.05);
});

test('a mixed Hindi and English meeting recorded with the English profile can be put right, and is found in either script', async () => {
  settings({ audioFormat: 'wav' });
  const { id } = addMeeting('Mixed', 'meeting-mixed.wav');
  await open();
  await page.getByRole('button', { name: /Mixed/ }).click();
  await menu('Spoken').selectOption('hi');
  expect(await menu('Model').inputValue()).toBe('tinyasr-hi');
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  const m = await until('the transcript', () => { const m = store().get(id); return m.status === 'ready' && m; });
  expect(m.language).toBe('hi');
  const text = store().transcript(id, m.activeTranscript!)!.segments.map((s) => s.text).join(' '), errors = wordErrorRate(fs.readFileSync(fixture('meeting-mixed.txt'), 'utf8'), text, true);
  console.log(`mixed speech: ${(errors * 100).toFixed(1)}% errors`);
  expect(errors).toBeLessThan(0.2);
  await page.getByText('release plan').first().waitFor();
  await shot('11-mixed');
  // Heard as "पेमेंट" by this model, and as "customer table" in English letters.
  for (const query of ['payment gateway', 'कस्टमर टेबल', 'सोमवार']) {
    await page.getByLabel('Search all meetings').fill(query);
    await page.locator('.hit mark').first().waitFor();
    await page.getByLabel('Search all meetings').fill('');
    await page.locator('.hit').waitFor({ state: 'detached' });
  }
});

test('a file that is not audio gives a clear message and leaves nothing behind', async () => {
  settings({});
  const broken = path.join(data, 'Broken.mp3');
  fs.writeFileSync(broken, 'not audio '.repeat(1000));
  await open();
  await choose(broken);
  await page.getByRole('button', { name: /Import a recording/ }).click();
  await page.getByText(/"Broken.mp3" could not be imported/).waitFor();
  expect(fs.readdirSync(path.join(data, 'meetings'))).toEqual([]);
});

test('loses no audio when the app is killed while making files smaller', async () => {
  settings({});
  const m = addMeeting('Shrinking', 'meeting-en.wav'), before = seconds(m, 1);
  store().update(m.id, { status: 'ready', shrinkAudio: true });
  await open();
  await until('the first small file', () => audioFiles(m).some((f) => f.includes('.opus')), 30_000);
  kill();
  expect(audioFiles(m).filter((f) => f.endsWith('.wav'))).toHaveLength(2);
  expect(only().tracks.every((t) => t.parts.every((p) => fs.existsSync(path.join(store().folder(m.id), p.file))))).toBe(true);
  await open();
  await until('the small files', () => !only().shrinkAudio);
  expect(audioFiles(m)).toEqual(['me.001.opus', 'others.001.opus']);
  await page.getByRole('button', { name: /Shrinking/ }).click();
  const duration = await page.evaluate(async (src) => { const a = new Audio(src); await new Promise((r, no) => { a.onloadedmetadata = r; a.onerror = no; }); return a.duration; }, `audio://meeting/${m.id}/others.001.opus`);
  expect(duration).toBeCloseTo(before, 0);
});

test('a meeting can be deleted while it plays', async () => {
  settings({});
  const m = addMeeting('Playing', 'meeting-en.wav'), folder = store().folder(m.id);
  await open();
  await app.evaluate(({ dialog, shell }) => {
    dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as unknown as typeof dialog.showMessageBox;
    const real = process.getBuiltinModule('node:fs');
    shell.trashItem = async (p) => { real.renameSync(p, `${p}-trashed`); real.rmSync(`${p}-trashed`, { recursive: true }); }; // the tests leave the real recycle bin alone
  });
  await page.getByRole('button', { name: /Playing/ }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Delete' }).click();
  await until('the deletion', () => !fs.existsSync(folder));
  await page.getByRole('button', { name: /Playing/ }).waitFor({ state: 'detached' });
});

test('profiles and corrections can be changed, and the shortcut and tray keep the app at hand', async () => {
  settings({ autoTranscribe: false });
  await open();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Add a profile' }).click();
  const name = page.getByLabel('Profile name').last();
  await name.fill('Standup');
  await name.press('Enter');
  await page.getByLabel('Spoken language').last().selectOption('hi');
  const added = await until('the profile', () => savedSettings().profiles.find((p: { name: string; language: string }) => p.name === 'Standup' && p.language === 'hi'));
  expect(added).toMatchObject({ live: 'tinyasr-hi', final: 'tinyasr-hi' });
  await menu('Profile').selectOption({ label: 'Standup' });
  await page.getByLabel('Heard as').fill('cube control');
  await page.getByLabel('Should be').fill('kubectl');
  await page.getByLabel('Should be').press('Enter');
  await until('the correction', () => savedSettings().corrections.length === 1 && savedSettings().profile === added.id);
  await shot('10-settings');

  // Another program has the first shortcut. The second one works.
  await app.evaluate(({ globalShortcut }) => {
    const seen = globalThis as unknown as { press(): void };
    globalShortcut.register = ((keys: string, run: () => void) => { if (keys === 'Ctrl+Alt+J') return false; seen.press = run; return true; }) as typeof globalShortcut.register;
  });
  await page.getByLabel('Shortcut', { exact: true }).press('Control+Alt+j');
  await page.getByText('The shortcut Ctrl+Alt+J cannot be used').waitFor();
  await page.getByLabel('Shortcut', { exact: true }).press('Control+Alt+k');
  await until('the shortcut', () => savedSettings().shortcut === 'Ctrl+Alt+K');

  // Closing hides the window. The shortcut still records, with the profile's language.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/ui/'))!.close());
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/ui/'))!.isVisible())).toBe(false);
  const press = () => app.evaluate(() => (globalThis as unknown as { press(): void }).press());
  await press();
  await until('a recording', () => only()?.status === 'recording');
  await page.waitForTimeout(3000);
  await press();
  expect(await until('the end', () => { const m = only(); return m.status === 'recorded' && m; })).toMatchObject({ language: 'hi', profile: added.id });

  // A second press while the audio is still starting also stops it.
  await page.getByRole('button', { name: 'Record', exact: true }).waitFor(); // the first one is saved completely
  await app.evaluate(() => { const { press } = globalThis as unknown as { press(): void }; press(); press(); });
  await until('the second recording to stop', () => { const { meetings } = store().list(); return meetings.length === 2 && meetings.every((m) => m.status !== 'recording'); }, 30_000);
  await page.getByRole('button', { name: 'Record', exact: true }).waitFor(); // quitting earlier would ask about the recording

  await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 50); });
  await new Promise<void>((resolve) => { const p = app.process(); if (p.exitCode !== null) resolve(); else p.once('exit', () => resolve()); });
});

test('continues an interrupted transcription without repeating finished work', async () => {
  settings({});
  const { id } = addMeeting('Long one', 'meeting-en.wav');
  await open();
  await page.getByRole('button', { name: /Long one/ }).click();
  await menu('Model').selectOption({ label: 'Qwen3-ASR 0.6B' });
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  const partial = path.join(store().folder(id), 'transcripts/partial_qwen3-asr-0.6b-int8.jsonl');
  const lines = () => fs.readFileSync(partial, 'utf8').trim().split('\n');
  await until('three pieces', () => lines().length >= 4);
  kill();
  const before = lines();
  await open();
  await until('the transcript', () => store().get(id).status === 'ready', 120_000);
  const [transcript] = store().transcripts(id);
  for (const line of before.slice(1)) for (const s of (JSON.parse(line) as { segments: { text: string }[] }).segments) expect(transcript!.segments.map((t) => t.text)).toContain(s.text);
  expect(wordErrorRate(fs.readFileSync(fixture('meeting-en.txt'), 'utf8'), transcript!.segments.map((s) => s.text).join(' '))).toBeLessThan(0.02);
  expect(fs.existsSync(partial)).toBe(false);
});

test('a crash in the speech process is reported and can be retried; a running one can be cancelled', async () => {
  settings({});
  const { id } = addMeeting('Crashy', 'meeting-en.wav');
  await open();
  await page.getByRole('button', { name: /Crashy/ }).click();
  await menu('Model').selectOption({ label: 'Qwen3-ASR 0.6B' });
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await page.getByText(/Finding speech|Transcribing with/).waitFor();
  crash((await processId('Speech'))[0]!);
  await page.getByText('Transcription failed').waitFor();
  expect(store().get(id).status).toBe('needs-attention');
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await until('the cancel', () => store().get(id).status === 'recorded');
  expect(store().get(id).error).toBeNull();
});

test('the window cannot run unknown commands, pass bad input or reach files', async () => {
  settings({});
  await open();
  const attempt = (name: string, input: unknown) => page.evaluate(([n, i]) => (window as unknown as { app: { call(n: string, i: unknown): Promise<unknown> } }).app.call(n as string, i).then(() => 'worked', (e: Error) => e.message), [name, input] as const);
  expect(await attempt('constructor', undefined)).toContain('Unknown command');
  expect(await attempt('openFolder', { id: '../../Windows' })).not.toBe('worked');
  expect(await attempt('saveSettings', { meetingsFolder: 'C:\\' })).toContain('folder button');
  expect(await attempt('installModel', { id: 'something-else' })).toContain('not in the list');
  expect(await page.evaluate(() => [typeof (globalThis as { require?: unknown }).require, typeof (globalThis as { process?: unknown }).process])).toEqual(['undefined', 'undefined']);
});

test('a meeting of four hours opens and can be edited without a long wait', async () => {
  settings({});
  const { id } = addMeeting('Long day', 'meeting-short-en.wav'), said = fs.readFileSync(fixture('meeting-en.txt'), 'utf8').split(/(?<=[.?!])\s+/).filter(Boolean);
  const t = store().addTranscript(id, {
    kind: 'final', model: { id: 'tinyasr-en', name: 'TinyASR English', licence: 'Apache-2.0', runtime: 'x' }, settings: {},
    segments: Array.from({ length: 3800 }, (_, i) => ({ id: `s${i}`, track: i % 3 ? 'others' as const : 'me' as const, speaker: ['Me', 'Speaker 1', 'Speaker 2'][i % 3]!, startMs: i * 3800, endMs: i * 3800 + 3500, text: said[i % said.length]!, echoOf: null, flags: [] })),
  });
  store().update(id, { status: 'ready', activeTranscript: t.id });
  await open();
  const timed = async (what: string, button: string, wanted: string) => { const ms = await drawn(button, wanted, 3800); console.log(`${what}: ${ms} ms`); return ms; };
  expect(await timed('open', 'Long day', '.transcript li p')).toBeLessThan(2500);
  expect(await timed('edit', 'Edit', '.transcript li textarea')).toBeLessThan(2500);
  const last = page.locator('.transcript textarea').last();
  await last.scrollIntoViewIfNeeded();
  await last.press('x');
  const typing = await page.evaluate(async () => {
    const field = [...document.querySelectorAll('.transcript textarea')].at(-1) as HTMLTextAreaElement, at = performance.now();
    field.focus();
    document.execCommand('insertText', false, 'y');
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    return Math.round(performance.now() - at);
  });
  console.log(`type a letter: ${typing} ms`);
  expect(typing).toBeLessThan(300);
  await last.fill('The very last line');
  await page.locator('.transcript li').last().locator('select').selectOption('Speaker 1');
  await shot('12-long-edit');
  await page.getByRole('button', { name: 'Save as new version' }).click();
  const edited = await until('the edited version', () => store().transcripts(id).find((v) => v.kind === 'edited'));
  expect(edited.segments).toHaveLength(3800);
  expect(edited.segments.at(-1)).toMatchObject({ text: 'The very last line', speaker: 'Speaker 1' });
});
