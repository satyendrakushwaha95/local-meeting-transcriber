/** Rules that matter once the app is installed: where files go, how long audio is kept, and what is logged. */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { inOneDrive, isInside } from '../../src/core/folders.js';
import { logTo } from '../../src/core/log.js';
import { localIso, MeetingStore, type Meeting } from '../../src/core/meetings.js';
import { audioUntil, due, hasAudio } from '../../src/core/retention.js';
import { temporaryFolder } from '../helpers.js';

const DAY = 86_400_000, model = { id: 'm', name: 'M', licence: 'MIT', runtime: 'x' };
const later = (days: number) => new Date(Date.now() + days * DAY);

function meeting(store: MeetingStore, change: Partial<Meeting> = {}, kind: 'live' | 'final' | null = 'final'): Meeting {
  const m = store.create({ title: 'Old', language: 'hi', tracks: [{ id: 'me' }], startedAt: new Date('2020-01-01T10:00:00Z') });
  fs.writeFileSync(path.join(store.folder(m.id), 'audio/me.001.wav'), 'x');
  if (kind) store.addTranscript(m.id, { kind, model, settings: {}, segments: [] });
  return store.update(m.id, { status: 'ready', durationMs: 1000, tracks: [{ id: 'me', label: 'Me', parts: [{ file: 'audio/me.001.wav', offsetMs: 0 }] }], ...change });
}

test('knows which folders OneDrive uploads', () => {
  const env = { OneDrive: 'C:\\Users\\A\\OneDrive', OneDriveCommercial: 'C:\\Users\\A\\OneDrive - Firm' };
  expect(inOneDrive('C:\\Users\\A\\OneDrive\\Documents\\Meetings', env, path.win32)).toBe(true);
  expect(inOneDrive('c:\\users\\a\\onedrive', env, path.win32)).toBe(true);
  expect(inOneDrive('C:\\Users\\A\\OneDrive - Firm\\x', env, path.win32)).toBe(true);
  expect(inOneDrive('C:\\Users\\A\\OneDrive2\\x', env, path.win32)).toBe(false);
  expect(inOneDrive('D:\\Meetings', env, path.win32)).toBe(false);
  expect(inOneDrive('C:\\Users\\A\\Documents', {}, path.win32)).toBe(false);
  expect(isInside('C:\\App\\..models', 'C:\\App', path.win32)).toBe(true);
  expect(inOneDrive('/Users/a/Library/CloudStorage/OneDrive-Personal/Meetings', {}, path.posix)).toBe(true);
  expect(inOneDrive('/Users/a/Library/CloudStorage/OneDrive - Firm', {}, path.posix)).toBe(true);
  expect(inOneDrive('/Users/a/Library/CloudStorage/Dropbox/OneDrive', {}, path.posix)).toBe(false);
  expect(inOneDrive('/Users/a/Documents/Meetings', {}, path.posix)).toBe(false);
});

test('audio is only due when a careful transcript is old enough', () => {
  const store = new MeetingStore(temporaryFolder());
  const old = meeting(store);
  meeting(store, { keepAudio: true });
  meeting(store, { audioRemovedAt: localIso() });
  meeting(store, { shrinkAudio: true });
  meeting(store, { status: 'needs-attention' });
  meeting(store, { status: 'recorded' });
  meeting(store, {}, 'live');
  meeting(store, {}, null);
  expect(due(store, 0, later(9999))).toEqual([]);
  expect(due(store, 30, later(29))).toEqual([]); // counted from the transcript, although the meeting is from 2020
  expect(due(store, 30, later(31)).map((m) => m.id)).toEqual([old.id]);
  expect(audioUntil(store, old, 30)!.getTime()).toBeCloseTo(later(30).getTime(), -4);

  store.addTranscript(old.id, { kind: 'final', model, settings: {}, segments: [] });
  expect(due(store, 30, later(31))).toHaveLength(1);
});

test('audio that comes back from the Recycle Bin can be used again', () => {
  const store = new MeetingStore(temporaryFolder()), m = meeting(store), folder = store.folder(m.id), file = path.join(folder, 'audio/me.001.wav');
  expect(hasAudio(m, folder)).toBe(true);
  fs.renameSync(file, `${file}.bin`);
  expect(hasAudio(m, folder)).toBe(false);
  fs.renameSync(`${file}.bin`, file);
  expect(hasAudio(m, folder)).toBe(true);
  expect(hasAudio({ ...m, tracks: [{ id: 'me', label: 'Me', parts: [] }] }, folder)).toBe(false);
});

test('the log stays small and never throws', () => {
  const file = path.join(temporaryFolder(), 'logs/app.log'), before = { warn: console.warn, error: console.error };
  console.warn = console.error = vi.fn();
  try {
    logTo(file);
    console.error('first', new Error('broken'));
    expect(fs.readFileSync(file, 'utf8')).toMatch(/^\S+ error first Error: broken/);
    fs.appendFileSync(file, 'x'.repeat(1_100_000));
    console.warn('second');
    expect(fs.readFileSync(file, 'utf8')).toMatch(/^\S+ warn second\n$/);
    expect(fs.existsSync(`${file}.old`)).toBe(true);
    fs.rmSync(path.dirname(file), { recursive: true });
    expect(() => console.error('gone')).not.toThrow();
  } finally { Object.assign(console, before); }
});
