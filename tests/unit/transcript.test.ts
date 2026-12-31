import { expect, test } from 'vitest';
import type { SpeechEngine } from '../../src/core/engine.js';
import { compareTranscripts, difference } from '../../src/core/compare.js';
import { corrector } from '../../src/core/corrections.js';
import { exportTranscript } from '../../src/core/export.js';
import { meetingSchema, type Transcript } from '../../src/core/meetings.js';
import { isRepetitive, mergeTracks, type RawSegment } from '../../src/core/merge.js';
import { joinSpans, padPieces, splitLong } from '../../src/core/pieces.js';
import { clock, wordErrorRate, words } from '../../src/core/text.js';
import { transcribeCarefully } from '../../src/workers/speech/retry.js';

const s = (seconds: number) => seconds * 16000;
const seg = (track: 'me' | 'others', start: number, end: number, text: string): RawSegment => ({ track, startMs: start * 1000, endMs: end * 1000, text });

test('joins speech across short pauses up to the limit', () => {
  const spans = [[0, 3], [3.5, 6], [7.5, 10], [10.5, 14], [20, 21]].map(([a, b]) => ({ start: s(a!), end: s(b!) }));
  expect(joinSpans(spans, [], { maxSamples: s(12) }).map((p) => [p.start / 16000, p.end / 16000])).toEqual([[0, 10], [10.5, 14], [20, 21]]);
});

test('keeps a cut where the other side answers, so the order of speakers is right', () => {
  const mine = [{ start: 0, end: s(2) }, { start: s(3.5), end: s(5) }];
  expect(joinSpans(mine, [{ start: s(2.2), end: s(3.2) }], { maxSamples: s(12) })).toHaveLength(2);
  expect(joinSpans(mine, [{ start: s(8), end: s(9) }], { maxSamples: s(12) })).toHaveLength(1);
});

test('widens pieces into the pause but never into each other or past the end', () => {
  const [first, second] = padPieces([{ start: s(0.1), end: s(2) }, { start: s(2.1), end: s(4) }], s(4.05));
  expect(first).toEqual({ start: 0, end: s(2.1) });
  expect(second).toEqual({ start: s(2), end: s(4.05) });
});

test('cuts speech without pauses at its quietest moment, losing nothing', () => {
  const audio = new Float32Array(s(30)).fill(0.5).fill(0.01, s(9), s(9.3));
  const pieces = splitLong([{ start: 0, end: s(30) }], s(12), (a, b) => audio.subarray(a, b));
  expect(pieces[0]!.end / 16000).toBeCloseTo(9.1, 0);
  expect(pieces.every((p, i) => p.end - p.start <= s(12) && p.start === (pieces[i - 1]?.end ?? 0))).toBe(true);
  expect(pieces.at(-1)!.end).toBe(s(30));
});

test('orders both tracks by time', () => {
  const merged = mergeTracks([seg('me', 5, 6, 'Second'), seg('others', 1, 2, 'First'), seg('me', 8, 9, '  ')], 'medium');
  expect(merged.map((m) => [m.id, m.speaker, m.text])).toEqual([['s0001', 'Others', 'First'], ['s0002', 'Me', 'Second']]);
});

test('marks echoes of the other side and leaves real replies alone', () => {
  const others = seg('others', 10, 15, "We're aiming for the fifteenth of January, if testing is finished.");
  const echo = seg('me', 10.3, 15.2, 'We are aiming for the 15th of January if testing is finished');
  const find = (mine: RawSegment, level: 'off' | 'medium' = 'medium') => mergeTracks([others, mine], level).find((m) => m.track === 'me')!.echoOf;
  expect(find(echo)).toBe('s0001');
  expect(find(echo, 'off')).toBeNull();
  expect(find(seg('me', 40, 45, echo.text))).toBeNull(); // the same words much later
  expect(find(seg('me', 11, 12, 'testing is finished'))).toBeNull(); // a short reply
  expect(find(seg('me', 12, 16, 'I think we should move the whole release to February instead'))).toBeNull();
});

test('recognises a model that is stuck in a loop', () => {
  expect(isRepetitive('thank you thank you thank you thank you thank you')).toBe(true);
  expect(isRepetitive('No, no, no, I said the third of May.')).toBe(false);
});

test('tries a doubtful piece again in halves and joins the times', async () => {
  const engine: SpeechEngine = { transcribe: async (a) => [{ start: 0, end: a.length / 16000, text: a.length > s(7) ? 'Oh' : 'now every single word is heard' }] };
  const { segments, doubtful } = await transcribeCarefully(engine, new Float32Array(s(10)), 'en');
  expect(doubtful).toBe(false);
  expect(segments.length).toBeGreaterThan(1);
  expect(segments[1]!.start).toBeCloseTo(segments[0]!.end, 3);
  expect(segments.at(-1)!.end).toBeCloseTo(10, 3);
});

test('flags a piece that stays doubtful, and accepts short answers', async () => {
  const quiet: SpeechEngine = { transcribe: async () => [{ start: 0, end: 1, text: 'Yes' }] };
  expect((await transcribeCarefully(quiet, new Float32Array(s(11)), 'en')).doubtful).toBe(true);
  expect((await transcribeCarefully(quiet, new Float32Array(s(1)), 'en')).doubtful).toBe(false);
});

test('compares words fairly', () => {
  expect(words("It's 40 ITEMS, ok?")).toEqual(['its', 'forty', 'items', 'ok']);
  expect(words('हिन्दी में बात')).toHaveLength(3);
  expect(wordErrorRate('one two three four', 'one too three')).toBe(0.5);
  expect(clock(3_725_000)).toBe('1:02:05');
});

test('exports safely, without echoes', () => {
  const meeting = meetingSchema.parse({ schemaVersion: 1, id: crypto.randomUUID(), title: 'Q1 *plan*', startedAt: '2026-12-30T14:00:00+05:30', durationMs: 61000, status: 'ready', language: 'en', tracks: [] });
  const segments = mergeTracks([seg('me', 1, 2, 'Use <b>bold</b> & [this](javascript:x)'), seg('others', 3, 4, 'Fine')], 'off');
  const transcript: Transcript = { schemaVersion: 1, id: 't', kind: 'final', basedOn: null, createdAt: meeting.startedAt, model: { id: 'm', name: 'M', licence: 'MIT', runtime: 'x' }, settings: {}, segments: [...segments, { ...segments[0]!, text: 'an echo', echoOf: 's0002' }] };
  const md = exportTranscript(meeting, transcript, { format: 'md', timestamps: true, speakers: true });
  expect(md).toContain('# Q1 \\*plan\\*');
  expect(md).toContain('[00:01] **Me:** Use \\<b\\>bold\\</b\\> \\& \\[this\\](javascript:x)');
  expect(md).not.toContain('an echo');
  expect(exportTranscript(meeting, transcript, { format: 'txt', timestamps: false, speakers: false }).split('\n\n').slice(1)).toEqual(['Use <b>bold</b> & [this](javascript:x)', 'Fine\n']);
});

test('corrects whole words and phrases in any capitals, and nothing inside other words', () => {
  const fix = corrector([{ from: 'cube control', to: 'kubectl' }, { from: 'cube', to: 'K$&be' }, { from: 'um', to: '' }, { from: 'c++', to: 'C++' }, { from: 'हिंदी', to: 'हिन्दी' }]);
  expect(fix('Cube  Control and the cube, um, album uses c++.')).toBe('kubectl and the K$&be, , album uses C++.');
  expect(fix('वह हिंदी बोलता है, हिंदीभाषी नहीं')).toBe('वह हिन्दी बोलता है, हिंदीभाषी नहीं');
  expect(corrector([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }])('a b')).toBe('b a');
  expect(corrector([])('  same  ')).toBe('  same  ');
});

test('subtitles have valid times and short lines, and text cannot break the format', () => {
  const meeting = meetingSchema.parse({ schemaVersion: 1, id: crypto.randomUUID(), title: 'T', startedAt: '2026-12-30T14:00:00+05:30', durationMs: 1, status: 'ready', language: 'en', tracks: [] });
  const long = 'word '.repeat(40).trim(), segments = mergeTracks([seg('me', 1, 11, long), seg('others', 3661.5, 3663, 'a <b> --> & c')], 'off');
  const transcript: Transcript = { schemaVersion: 1, id: 't', kind: 'final', basedOn: null, createdAt: meeting.startedAt, model: { id: 'm', name: 'M', licence: 'MIT', runtime: 'x' }, settings: {}, segments };
  const srt = exportTranscript(meeting, transcript, { format: 'srt', timestamps: false, speakers: true }), vtt = exportTranscript(meeting, transcript, { format: 'vtt', timestamps: false, speakers: false });
  const cues = srt.trim().split('\n\n').map((c) => c.split('\n'));
  expect(cues.map((c) => c.length)).toEqual([3, 3, 3, 3]);
  expect(cues.every((c) => /^\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}$/.test(c[1]!) && c[2]!.length < 95)).toBe(true);
  expect(cues[0]![1]!.startsWith('00:00:01,000')).toBe(true);
  expect(cues[2]![1]!.endsWith('00:00:11,000')).toBe(true);
  expect(cues.slice(0, 3).map((c) => c[2]!.replace('Me: ', '')).join(' ')).toBe(long);
  expect(cues[3]).toEqual(['4', '01:01:01,500 --> 01:01:03,000', 'Others: a ‹b› → & c']);
  expect(vtt.startsWith('WEBVTT\n\n00:00:01.000 --> ')).toBe(true);
  expect(vtt).toContain('a &lt;b&gt; --&gt; &amp; c');
});

test('compares versions by time, ignoring capitals, punctuation and different cuts', () => {
  const left = mergeTracks([seg('me', 0, 4, 'We ship on Friday. Is it tested?'), seg('others', 5, 6, 'Yes')], 'off');
  const right = mergeTracks([seg('me', 0, 2, 'we ship on Monday'), seg('me', 1.9, 4, 'is it tested'), seg('others', 5, 6, 'Yes.'), seg('others', 8, 9, 'Good')], 'off');
  const rows = compareTranscripts(left, right);
  expect(rows.map((r) => [r.speaker, r.changed])).toEqual([['Me', true], ['Others', false], ['Others', true]]);
  expect(rows[0]!.left).toEqual([{ text: 'We ship on', changed: false }, { text: 'Friday.', changed: true }, { text: 'Is it tested?', changed: false }]);
  expect(rows[2]).toMatchObject({ left: [], right: [{ text: 'Good', changed: true }] });
  expect(difference(Array(3000).fill('a'), Array(3000).fill('a'))[0]).toHaveLength(1); // too long to compare, but quick
});
