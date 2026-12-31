import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { MeetingStore } from '../../src/core/meetings.js';
import { mergeTracks } from '../../src/core/merge.js';
import { joinSpans } from '../../src/core/pieces.js';
import { SearchIndex } from '../../src/core/search.js';
import { average, groupVoices, mixedTrack, recognise, shareWords, speakerLabels, turnsOf, voiceAt, windowsOf, type Window } from '../../src/core/voices.js';
import { Voices } from '../../src/main/voices.js';
import { temporaryFolder } from '../helpers.js';

const s = (seconds: number) => Math.round(seconds * 16000), SIZE = 32;
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5;
/** Each person points in their own direction. Noise makes windows of one person as different as in real speech. */
const say = (person: number, noise = 0.15): Float32Array => Float32Array.from(average([Array.from({ length: SIZE }, (_, i) => (i === person ? 1 : 0) + random() * noise * 2)]));
const talk = (people: number[], noise?: number): Window[] => people.map((p, i) => ({ start: s(i), end: s(i + 1.5), vector: say(p, noise) }));

test('groups windows by voice, in order of first appearance', () => {
  const people = Array.from({ length: 90 }, (_, i) => [4, 1, 7][Math.floor(i / 5) % 3]!);
  expect(groupVoices(talk(people))).toEqual(people.map((p) => [4, 1, 7].indexOf(p)));
  expect(new Set(groupVoices(talk(Array(40).fill(3)))).size).toBe(1);
  expect(groupVoices([])).toEqual([]);
  expect(groupVoices(talk([2]))).toEqual([0]);
});

test('a cough or a few odd windows are not another person', () => {
  const people = [...Array<number>(30).fill(0), 9, 10, ...Array<number>(30).fill(1)];
  const voices = groupVoices(talk(people));
  expect(new Set(voices).size).toBe(2);
  expect(voices.at(-1)).toBe(1);
});

test('uses the number of people you give, more or fewer than it would find', () => {
  const people = Array.from({ length: 80 }, (_, i) => Math.floor(i / 10) % 4), windows = talk(people);
  expect(new Set(groupVoices(windows, 2)).size).toBe(2);
  expect(groupVoices(windows, 4)).toEqual(people);
  const alike = Array.from({ length: 60 }, (_, i): Window => ({ start: s(i), end: s(i + 1.5), vector: Float32Array.from(average([say(0, 0.05), say(0, 0.05), say(1 + Math.floor(i / 10) % 2, 0.05)])) }));
  expect(new Set(groupVoices(alike)).size).toBe(1);
  expect(groupVoices(alike, 2)).toEqual(alike.map((_, i) => Math.floor(i / 10) % 2));
});

test('hours of speech are grouped in blocks with the same result', { timeout: 60_000 }, () => {
  const people = Array.from({ length: 9000 }, (_, i) => Math.floor(i / 7) % 5), before = Date.now();
  expect(groupVoices(talk(people))).toEqual(people);
  expect(Date.now() - before).toBeLessThan(30_000);
});

test('cuts speech where the voice changes and ignores a single odd window', () => {
  const span = { start: s(10), end: s(17) }, windows = windowsOf(span);
  expect(windows[0]).toEqual({ start: s(10), end: s(11.5) });
  expect(windows.at(-1)!.end).toBe(s(17));
  const half = Math.ceil(windows.length / 2), voices = windows.map((_, i) => (i < half ? 0 : 1));
  const turns = turnsOf(span, windows, voices);
  expect(turns.map((t) => t.voice)).toEqual([0, 1]);
  expect([turns[0]!.start, turns[1]!.end]).toEqual([span.start, span.end]);
  expect(turns[0]!.end).toBe(turns[1]!.start);
  expect(turnsOf(span, windows, windows.map((_, i) => (i === 2 ? 1 : 0)))).toEqual([{ ...span, voice: 0 }]);
  expect(turnsOf(span, windows, voices, () => s(13.33))[1]!.start).toBe(s(13.33));
  expect(windowsOf({ start: 5, end: 105 })).toEqual([{ start: 5, end: 105 }]);
  expect(voiceAt(turns, s(9), s(11))).toBe(0);
  expect(voiceAt(turns, s(20), s(21))).toBeUndefined();
});

test('speech of different people is not joined into one piece', () => {
  const spans = [{ start: 0, end: s(2), voice: 0 }, { start: s(2.1), end: s(4), voice: 0 }, { start: s(4), end: s(6), voice: 1 }];
  expect(joinSpans(spans, [], { maxSamples: s(12) })).toEqual([{ start: 0, end: s(4), voice: 0 }, { start: s(4), end: s(6), voice: 1 }]);
});

test('divides the words of a sentence between the people who said them', () => {
  const words = 'so we ship today yes we do'.split(' ').map((text, i) => ({ text, start: i, end: i + 0.8 })), whole = { start: 0, end: 6.8, text: 'so we ship today yes we do' };
  const share = (...turns: [number, number, number][]) => shareWords({ ...whole, words }, turns.map(([a, b, voice]) => ({ start: s(100 + a), end: s(100 + b), voice })), s(100)).map((x) => [x.voice, x.text, x.start, x.end]);
  expect(share([0, 4, 0], [4, 7, 1])).toEqual([[0, 'so we ship today', 0, 3.8], [1, 'yes we do', 4, 6.8]]);
  expect(share([0, 7, 2])).toEqual([[2, whole.text, 0, 6.8]]);
  expect(share([0, 1, 1], [1, 7, 0])).toEqual([[0, whole.text, 0, 6.8]]); // one word at the edge is a matter of timing
  expect(share([0, 3, 0], [3, 4, 1], [4, 7, 0])).toEqual([[0, whole.text, 0, 6.8]]);
  expect(share([1, 2.5, 0])).toEqual([[0, whole.text, 0, 6.8]]); // words outside every turn go to the nearest
  expect(share()).toEqual([[undefined, whole.text, 0, 6.8]]);
  expect(shareWords(whole, [{ start: s(2), end: s(5), voice: 3 }], 0)).toEqual([{ ...whole, voice: 3 }]);
});

test('names speakers, and keeps the track name for one unknown voice', () => {
  expect(speakerLabels([null], 'Others')).toEqual(['Others']);
  expect(speakerLabels(['Priya'], 'Others')).toEqual(['Priya']);
  expect(speakerLabels([null, 'Priya', null], 'Others')).toEqual(['Speaker 1', 'Priya', 'Speaker 2']);
  const raw = [{ track: 'others' as const, startMs: 0, endMs: 1000, text: 'Hello', voice: 1 }, { track: 'me' as const, startMs: 2000, endMs: 3000, text: 'Hi' }];
  expect(mergeTracks(raw, 'off', {}, ['Speaker 1', 'Priya']).map((x) => x.speaker)).toEqual(['Priya', 'Me']);
  expect([mixedTrack(['me', 'others']), mixedTrack(['me']), mixedTrack([])]).toEqual(['others', 'me', undefined]);
});

test('recognises a voice only when it is clearly that person', () => {
  const at = (...on: [number, number][]) => average([Array.from({ length: SIZE }, (_, i) => on.find(([k]) => k === i)?.[1] ?? 0)]);
  const known = [{ name: 'Asha', vector: at([0, 1]) }, { name: 'Ravi', vector: at([1, 1]) }];
  expect(recognise([at([0, 1], [5, 0.3]), at([7, 1]), at([1, 1], [6, 0.5])], known)).toEqual(['Asha', null, 'Ravi']);
  expect(recognise([at([0, 1], [1, 0.95])], known)).toEqual([null]); // could be either
  expect(recognise([at([0, 1], [5, 0.6]), at([0, 1])], known)).toEqual([null, 'Asha']); // one name, one person
  expect(recognise([[1, 0]], known)).toEqual([null]); // made by another model
});

/** Stands in for the encryption of Windows. */
const vault = (key = 7) => ({ isEncryptionAvailable: () => key > 0, encryptString: (t: string) => Buffer.from(`${key}|${t}`).map((b) => b ^ key), decryptString: (d: Buffer) => { const [k, t] = d.map((b) => b ^ key).toString().split('|'); if (k !== String(key)) throw new Error('wrong key'); return t!; } });

test('remembered voices are encrypted, improved, forgotten and deleted', () => {
  const file = path.join(temporaryFolder(), 'voices.json'), voices = new Voices(file, vault());
  expect(voices.list()).toEqual([]);
  voices.remember('Asha', 'm', [1, 0]);
  voices.remember('Asha', 'm', [0, 1]);
  voices.remember('Ravi', 'm', [0, 1]);
  expect(fs.readFileSync(file, 'utf8')).not.toMatch(/vector|0\.7|\[1,0\]/);
  const [asha] = voices.known('m');
  expect(asha!.vector[0]).toBeCloseTo(Math.SQRT1_2);
  expect(voices.known('another model')).toEqual([]);
  expect(new Voices(file, vault(9)).known('m')).toEqual([]);
  expect(() => new Voices(file, vault(0)).remember('X', 'm', [1])).toThrow('cannot encrypt');
  voices.forget(voices.list().find((v) => v.name === 'Asha')!.id);
  expect(voices.list().map((v) => v.name)).toEqual(['Ravi']);
  voices.forget(voices.list()[0]!.id);
  expect(fs.existsSync(file)).toBe(false);
  fs.writeFileSync(file, 'broken');
  expect(() => voices.known('m')).toThrow('could not be read');
  voices.clear();
  expect(voices.known('m')).toEqual([]);
});

test('renaming a speaker changes the transcript, its texts and the search, but no words', async () => {
  const dir = temporaryFolder(), store = new MeetingStore(path.join(dir, 'meetings')), m = store.create({ title: 'Call', language: 'en', tracks: [{ id: 'me' }, { id: 'others' }] });
  const line = (id: string, speaker: string, text: string) => ({ id, track: 'others' as const, speaker, startMs: 0, endMs: 1000, text, echoOf: null, flags: [] });
  const model = { id: 'm', name: 'M', licence: 'MIT', runtime: 'r' };
  const t = store.addTranscript(m.id, { kind: 'final', model, settings: {}, recognised: ['Priya'], segments: [line('s1', 'Speaker 1', 'I met Speaker 1 yesterday'), line('s2', 'Speaker 2', 'Fine'), line('s3', 'Priya', 'Yes')] });
  store.update(m.id, { activeTranscript: t.id, status: 'ready' });
  const block = (text: string, who: string | null) => ({ id: 'b', kind: 'action' as const, speaker: 'Speaker 1', who, due: null, text, sourceSegments: ['s1'], flags: [], checked: false, generated: null });
  const r = store.addRewrite(m.id, { transcript: t.id, style: { id: 's', name: 'S', structure: 'summary', write: 'spoken' }, prompt: '', model, settings: {}, blocks: [block('Speaker 1 and Speaker 10 agree', 'Speaker 1')] });
  const index = new SearchIndex(path.join(dir, 'search.db'));
  await index.sync(store);
  store.renameSpeaker(m.id, t.id, 'Speaker 1', 'Asha $& Rao');
  await index.sync(store);
  expect(store.transcript(m.id, t.id)!.segments.map((x) => [x.speaker, x.text])).toEqual([['Asha $& Rao', 'I met Speaker 1 yesterday'], ['Speaker 2', 'Fine'], ['Priya', 'Yes']]);
  expect(store.rewrite(m.id, r.id)!.blocks[0]).toMatchObject({ speaker: 'Asha $& Rao', who: 'Asha $& Rao', text: 'Asha $& Rao and Speaker 10 agree' });
  expect(index.search('yesterday')[0]!.hits[0]!.speaker).toBe('Asha $& Rao');
  store.renameSpeaker(m.id, t.id, 'Speaker 2', 'Priya'); // joins them, and now you named this speaker
  expect(store.transcript(m.id, t.id)).toMatchObject({ recognised: [], segments: [{}, { speaker: 'Priya' }, { speaker: 'Priya' }] });
  index.close();
  expect(() => store.renameSpeaker(m.id, t.id, 'Speaker 2', 'X')).toThrow('no longer exists');
});
