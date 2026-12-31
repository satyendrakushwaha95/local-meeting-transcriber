import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { MeetingStore } from '../../src/core/meetings.js';
import { activeProfile, loadSettings, saveSettings, settingsSchema } from '../../src/core/settings.js';
import { WavReader, WavWriter } from '../../src/core/wav.js';
import { temporaryFolder } from '../helpers.js';

const store = () => new MeetingStore(temporaryFolder());
const transcript = (text: string) => ({
  kind: 'final' as const, model: { id: 'm', name: 'M', licence: 'MIT', runtime: 'x' }, settings: {},
  segments: [{ id: 's0001', track: 'me' as const, speaker: 'Me', startMs: 0, endMs: 1000, text, echoOf: null, flags: [] }],
});

test('creates readable folders, also for Hindi titles, unusable characters and repeated names', () => {
  const s = store();
  const names = ['Project: sync? <1/2>', 'साप्ताहिक बैठक', 'Same', 'Same', '..\\..'].map((t) => path.basename(s.folder(s.create({ title: t, language: 'en', tracks: [{ id: 'me' }] }).id)).slice(16));
  expect(names).toEqual(['project-sync-1-2', 'साप्ताहिक-बैठक', 'same', 'same-2', 'meeting']);
  expect(s.list().meetings.map((m) => m.title)).toContain('Project: sync? <1/2>');
});

test('keeps every transcript version, newest first, also when both are made in one second', async () => {
  const s = store(), { id } = s.create({ title: 'A', language: 'en', tracks: [{ id: 'me' }] });
  const first = s.addTranscript(id, transcript('one'));
  await new Promise((r) => setTimeout(r, 20));
  const second = s.addTranscript(id, transcript('two'));
  expect(first.id).not.toBe(second.id);
  expect(s.transcripts(id).map((t) => t.segments[0]!.text)).toEqual(['two', 'one']);
});

test('a damaged, newer or unsafe meeting is reported and does not hide the others', () => {
  const s = store();
  s.create({ title: 'Good', language: 'en', tracks: [{ id: 'me' }] });
  const broken = ['{"schemaVersion": 1, "ti', JSON.stringify({ schemaVersion: 2 })];
  for (const [i, text] of broken.entries()) { fs.mkdirSync(path.join(s.root, `bad${i}`)); fs.writeFileSync(path.join(s.root, `bad${i}`, 'meeting.json'), text); }
  const unsafe = s.create({ title: 'Unsafe', language: 'en', tracks: [{ id: 'me' }] }), file = path.join(s.folder(unsafe.id), 'meeting.json');
  fs.writeFileSync(file, JSON.stringify({ ...unsafe, tracks: [{ id: 'me', label: 'Me', parts: [{ file: '../../secret.wav', offsetMs: 0 }] }] }));
  const { meetings, damaged } = s.list();
  expect(meetings.map((m) => m.title)).toEqual(['Good']);
  expect(damaged).toHaveLength(3);
});

test('a failed write leaves the previous file untouched', () => {
  const s = store(), { id } = s.create({ title: 'Before', language: 'en', tracks: [{ id: 'me' }] });
  expect(() => s.update(id, { durationMs: -1 })).toThrow();
  expect(s.get(id).title).toBe('Before');
});

test('repairs a recording that was cut off, using the audio on disk', () => {
  const s = store(), { id, tracks } = s.create({ title: 'Crash', language: 'en', tracks: [{ id: 'me' }] }), file = path.join(s.folder(id), 'audio/me.001.wav');
  const writer = new WavWriter(file);
  writer.write(new Int16Array(16000).fill(7));
  writer.flush();
  writer.write(new Int16Array(8000).fill(7)); // written, but the header was not refreshed before the crash
  s.update(id, { tracks: [{ ...tracks[0]!, parts: [{ file: 'audio/me.001.wav', offsetMs: 2000 }] }] });
  expect(fs.readFileSync(file).readUInt32LE(40)).toBe(32000);
  s.recover();
  expect(s.get(id)).toMatchObject({ status: 'recorded', durationMs: 3500, recovered: true, error: null });
  expect(fs.readFileSync(file).readUInt32LE(40)).toBe(48000);
  writer.close();
  const reader = new WavReader(file);
  expect(reader.samples).toBe(24000);
  expect(reader.read(23999, 99999)).toHaveLength(1);
  reader.close();
});

test('marks a recording without audio as needing attention', () => {
  const s = store(), { id } = s.create({ title: 'Empty', language: 'en', tracks: [{ id: 'me' }] });
  s.recover();
  expect(s.get(id).status).toBe('needs-attention');
});

test('one bad setting falls back to its default and the others are kept', () => {
  const file = path.join(temporaryFolder(), 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ threads: 'many', profile: 'hindi', maxPieceSeconds: 900 }));
  expect(loadSettings(file).settings).toMatchObject({ threads: 6, profile: 'hindi', maxPieceSeconds: 12 });
  saveSettings(file, { ...settingsSchema.parse({}), threads: 3 });
  expect(loadSettings(file).settings.threads).toBe(3);
});

test('a damaged settings file is kept and reported', () => {
  const dir = temporaryFolder(), file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{"threads": 4');
  expect(loadSettings(file).problem).toContain('defaults are in use');
  expect(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), 'utf8')).toBe('{"threads": 4');
});

test('settings from before profiles keep the chosen models and language', () => {
  const file = path.join(temporaryFolder(), 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ language: 'hi', finalModels: { en: 'tinyasr-en', hi: 'my-model' } }));
  const { settings } = loadSettings(file);
  expect(activeProfile(settings)).toMatchObject({ id: 'hindi', language: 'hi', final: 'my-model' });
  expect(settings.profiles[0]).toMatchObject({ id: 'english', final: 'tinyasr-en' });
});

test('rewriting is off at first, and stays on for people who let it run by itself', () => {
  const file = path.join(temporaryFolder(), 'settings.json'), read = (saved: object) => { fs.writeFileSync(file, JSON.stringify(saved)); return loadSettings(file).settings.rewriting; };
  expect([read({}), read({ autoRewrite: false }), read({ autoRewrite: true }), read({ autoRewrite: true, rewriting: false }), read({ rewriting: true })]).toEqual([false, false, true, false, true]);
});

test('one bad correction or profile does not lose the others, and there is always a profile', () => {
  const read = (change: object) => settingsSchema.parse(change);
  expect(read({ corrections: [{ from: 'cube control', to: 'kubectl' }, { from: 5 }, { from: '', to: 'x' }] }).corrections).toEqual([{ from: 'cube control', to: 'kubectl' }]);
  expect(read({ profiles: [{ id: 'a' }] }).profiles).toHaveLength(3);
  expect(activeProfile(read({ profile: 'deleted' })).id).toBe('english');
});

test('a meeting changed outside the app is read again', () => {
  const s = store(), m = s.create({ title: 'Before', language: 'en', tracks: [{ id: 'me' }] });
  expect(s.list().meetings[0]!.title).toBe('Before');
  fs.writeFileSync(path.join(s.folder(m.id), 'meeting.json'), JSON.stringify({ ...m, title: 'After, by hand' }));
  expect(s.list().meetings[0]!.title).toBe('After, by hand');
});
