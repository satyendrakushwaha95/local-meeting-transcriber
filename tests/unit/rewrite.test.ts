import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { Rewriter } from '../../src/core/catalogue.js';
import { exportRewrite } from '../../src/core/export.js';
import { sentences } from '../../src/core/locate.js';
import { MeetingStore, type TranscriptSegment } from '../../src/core/meetings.js';
import { BadReply, localAddress, Ollama, OllamaMissing } from '../../src/core/ollama.js';
import { chunks, fillPrompt, rewrite, units, type Question, type RewriteInput } from '../../src/core/rewrite.js';
import { Styles, type Style } from '../../src/core/styles.js';
import { fakeOllama, type FakeOllama } from '../fake-ollama.js';
import { root, temporaryFolder } from '../helpers.js';

const line = (n: number, speaker: string, text: string, startMs = n * 5000): TranscriptSegment => ({ id: `s${n}`, track: speaker === 'Me' ? 'me' : 'others', speaker, startMs, endMs: startMs + 4000, text, echoOf: null, flags: [] });
const style = (structure: Style['structure'], write: Style['write'] = 'spoken'): Style => ({ id: 'x', name: 'X', structure, write, prompt: 'Do it.\n\n{{language}}\n\n{{vocabulary}}\n\n{{segments}}' });
const run = (segments: TranscriptSegment[], s: Style, ask: (q: Question) => unknown, more: Partial<RewriteInput> = {}) =>
  rewrite({ segments, style: s, language: 'en', vocabulary: [], chunkWords: 400, ask: async (q) => ask(q), onProgress() {}, ...more });

const talk = [line(1, 'Me', 'um the budget is is 12 percent'), line(2, 'Others', 'no we do not have have that much'), { ...line(3, 'Me', 'no we do not'), echoOf: 's2' }, line(4, 'Others', 'ask Rahul about it on Friday')];

test('every line gets its text and its source; echoes are left out', async () => {
  const seen: Question[] = [];
  const blocks = await run(talk, style('lines'), (q) => { seen.push(q); return { 1: 'The budget is 12 percent.', 2: 'Others: No, we do not have that much.', 3: 'Ask Rahul about it on Friday.' }; });
  expect(blocks.map((b) => [b.text, b.sourceSegments, b.flags])).toEqual([['The budget is 12 percent.', ['s1'], []], ['No, we do not have that much.', ['s2'], []], ['Ask Rahul about it on Friday.', ['s4'], []]]);
  expect(seen).toHaveLength(1);
  expect(seen[0]!.prompt).toContain('[1] Me: um the budget is is 12 percent');
});

test('a doubtful line is tried again, and the better answer is kept', async () => {
  const blocks = await run(talk, style('lines'), (q) => (q.attempt ? { 1: 'The budget is 12 percent.', 2: 'We have that much.' } : { 1: 'The budget is 20 percent.', 2: 'We have that much money.', 3: 'Ask Rahul about it on Friday.' }));
  expect(blocks.map((b) => b.flags.map((f) => f.kind))).toEqual([[], ['lost-not'], []]);
});

test('without a usable answer the original words stay, and are marked', async () => {
  const bad = await run(talk, style('lines'), () => { throw new BadReply('cut off'); });
  expect(bad.map((b) => b.text)).toEqual(['um the budget is is 12 percent', 'no we do not have have that much', 'ask Rahul about it on Friday']);
  expect(bad.every((b) => b.flags[0]!.kind === 'failed')).toBe(true);
  // Other failures stop the work instead of filling the meeting with marks.
  await expect(run(talk, style('lines'), () => { throw new OllamaMissing('gone'); })).rejects.toThrow('gone');
  // "Hmm" can become nothing. That is no failure.
  expect(await run([line(1, 'Me', 'Hmm.')], style('lines'), () => ({ 1: '' }))).toMatchObject([{ text: 'Hmm.', flags: [] }]);
});

test('paragraphs join lines of one speaker until a long pause, another speaker or 90 words', () => {
  const long = 'word '.repeat(50).trim();
  const all = units([line(1, 'Me', 'a'), line(2, 'Me', 'b'), line(3, 'Me', 'c', 60_000), line(4, 'Others', long, 65_000), line(5, 'Others', long, 70_000)], 'paragraphs');
  expect(all.map((u) => u.segments.map((s) => s.id))).toEqual([['s1', 's2'], ['s3'], ['s4'], ['s5']]);
});

test('long meetings are split, and Hindi counts as more work than English', () => {
  const many = (text: string) => Array.from({ length: 200 }, () => ({ text }));
  expect(chunks(many('we talked about the release date again'), 400).length).toBeLessThan(chunks(many('हमने फिर से रिलीज़ की तारीख पर बात की'), 400).length);
  expect(chunks(many('ठीक है'), 100).flat()).toHaveLength(200);
  expect(chunks([], 100)).toEqual([]);
});

test('the prompt gets the language, the spellings and the lines, also when it forgot them', () => {
  const p = fillPrompt(style('lines'), 'hi', ['kubectl', 'Prisma'], '[1] Me: costs $& and {{language}}');
  expect(p).toContain('kubectl, Prisma');
  expect(p).toContain('Devanagari');
  expect(p).toContain('[1] Me: costs $& and {{language}}');
  expect(fillPrompt({ prompt: 'Short.', write: 'en' }, 'hi', [], 'LINES')).toBe('Short.\n\nLINES');
  expect(fillPrompt(style('lines', 'en'), 'hi', [], '')).toContain('Write in English.');
});

const none = { overview: [], decisions: [], actions: [], questions: [] };
const isCheck = (q: Question) => q.system.startsWith('You check');

test('a summary links to its lines, and claims the lines do not support are marked', async () => {
  const blocks = await run(talk, style('summary', 'en'), (q) => {
    if (isCheck(q)) { expect(q.prompt).toContain('Claim: Decision: The budget is approved.'); return { 1: 'yes', 2: 'no', 3: 'yes' }; }
    return { ...none, overview: [{ text: 'They discussed the budget.', lines: [1, 2] }], decisions: [{ text: 'The budget is approved.', lines: [1] }], actions: [{ who: 'Rohit', text: 'Answer the question.', due: 'none', lines: [3] }] };
  });
  expect(blocks.map((b) => [b.kind, b.who, b.due, b.sourceSegments, b.flags.map((f) => `${f.kind} ${f.detail}`)])).toEqual([
    ['overview', null, null, ['s1', 's2'], []], ['decision', null, null, ['s1'], ['unsupported ']], ['action', 'Rohit', null, ['s4'], ['new-name Rohit']],
  ]);
});

test('a source that does not exist is refused, and a failed part says so', async () => {
  const blocks = await run(talk, style('summary', 'en'), () => ({ ...none, overview: [{ text: 'Something.', lines: [99] }] }));
  expect(blocks).toMatchObject([{ kind: 'overview', sourceSegments: ['s1', 's2', 's4'], flags: [{ kind: 'failed' }] }]);
});

test('parts of a long meeting are combined, and no decision gets lost on the way', async () => {
  const long = Array.from({ length: 60 }, (_, i) => line(i + 1, i % 2 ? 'Me' : 'Others', `topic ${'word '.repeat(40)}`));
  let part = 0;
  const steps: [number, number][] = [];
  const blocks = await run(long, style('summary', 'en'), (q) => {
    if (isCheck(q)) return Object.fromEntries(Object.keys((q.schema as { properties: object }).properties).map((k) => [k, 'yes']));
    if (!q.prompt.includes('notes from its parts')) { part++; return { ...none, overview: [{ text: 'About a topic.', lines: [1] }], decisions: [{ text: `Choose topic word.`, lines: [2] }] }; }
    return { ...none, overview: [{ text: 'All about a topic.', lines: [1, 3] }], decisions: [{ text: 'Choose topic word.', lines: [2] }] };
  }, { chunkWords: 100, onProgress: (d, t) => steps.push([d, t]) });
  expect(part).toBeGreaterThan(2);
  expect(blocks.filter((b) => b.kind === 'overview')).toHaveLength(1);
  expect(blocks.filter((b) => b.kind === 'decision')).toHaveLength(part);
  expect(steps.at(-1)).toEqual([part + 1, part + 2]);
});

test('a clicked sentence plays the line it came from', () => {
  const from = [line(1, 'Me', 'we ship the invoice module'), line(2, 'Me', 'और payment gateway का status क्या है'), line(3, 'Me', 'Anita is on leave')];
  expect(sentences('We will ship the invoice module. पेमेंट gateway का status क्या है? Anita is on leave.', from).map((s) => s.source!.id)).toEqual(['s1', 's2', 's3']);
  expect(sentences('Eins. Zwei. Drei.', from).map((s) => s.source!.id)).toEqual(['s1', 's2', 's3']);
  expect(sentences('Text.', [])).toEqual([{ text: 'Text.', source: undefined }]);
});

test('styles: yours replace the built-in ones, survive a round trip and can be restored', () => {
  const own = temporaryFolder(), styles = new Styles(path.join(root, 'config/prompts'), own), { styles: standard, problems } = styles.list();
  expect(problems).toEqual([]);
  expect(standard.map((s) => [s.id, s.structure, s.write])).toEqual([['clean', 'lines', 'spoken'], ['readable', 'paragraphs', 'spoken'], ['summary', 'summary', 'en']]);
  for (const s of standard) expect(s.prompt).toMatch(/\{\{language\}\}[\s\S]*\{\{vocabulary\}\}[\s\S]*\{\{segments\}\}/);
  styles.save({ ...standard[0]!, prompt: 'Nur: dies\n---\n{{segments}}' });
  styles.save({ id: 'mine', name: 'For my boss: short', structure: 'summary', write: 'en', prompt: 'Short.' });
  fs.writeFileSync(path.join(own, 'broken.md'), 'no head');
  const after = styles.list();
  expect(after.styles.find((s) => s.id === 'clean')).toMatchObject({ prompt: 'Nur: dies\n---\n{{segments}}', changed: true, builtIn: true });
  expect(after.styles.find((s) => s.id === 'mine')).toMatchObject({ name: 'For my boss: short', builtIn: false });
  expect(after.problems).toEqual([expect.stringContaining('broken.md')]);
  expect(() => styles.save({ ...standard[0]!, id: '../evil' })).toThrow();
  styles.remove('clean');
  expect(styles.list().styles.find((s) => s.id === 'clean')).toEqual(standard[0]);
});

test('rewrites are stored beside the transcripts, and your changes keep the model’s words', () => {
  const store = new MeetingStore(temporaryFolder()), m = store.create({ title: 'Plan *A*', language: 'en', tracks: [{ id: 'me' }] });
  const transcript = store.addTranscript(m.id, { kind: 'final', model: { id: 'm', name: 'M', licence: 'MIT', runtime: 'r' }, settings: {}, segments: talk });
  const block = { speaker: null, who: null, due: null, checked: false, generated: null, flags: [] };
  const saved = store.addRewrite(m.id, {
    transcript: transcript.id, style: { id: 'summary', name: 'Summary', structure: 'summary', write: 'en' }, prompt: 'p', model: { id: 'q', name: 'Q', licence: 'MIT', runtime: 'ollama q:1' }, settings: {},
    blocks: [{ ...block, id: 'b1', kind: 'overview', text: 'A budget talk.', sourceSegments: ['s1'] }, { ...block, id: 'b2', kind: 'action', who: 'Rahul', due: 'Friday', text: 'Answer <b>.', sourceSegments: ['s4'], flags: [{ kind: 'unsupported', detail: '' }] }, { ...block, id: 'b3', kind: 'action', who: 'Me', text: 'Wait.', sourceSegments: ['s1'] }],
  });
  expect(saved.id).toMatch(/^summary_q_\d{8}-\d{6}$/);
  const text = (format: 'md' | 'txt') => exportRewrite(m, store.rewrites(m.id)[0]!, transcript, { format, timestamps: true, speakers: true });
  expect(text('md')).toContain('## Overview\n\nA budget talk.\n\n## Action items\n\n- [00:20] **Rahul:** Answer \\<b\\>. (Friday) [not checked]\n- [00:05] **Me:** Wait.\n');
  expect(text('md')).toContain('1 passage is marked');
  store.reviewRewrite(m.id, saved.id, 'b2', { checked: true, text: 'Answer the bank.' });
  expect(store.rewrite(m.id, saved.id)!.blocks[1]).toMatchObject({ text: 'Answer the bank.', generated: 'Answer <b>.', checked: true });
  expect(text('txt')).not.toContain('not checked');
  expect(() => store.reviewRewrite(m.id, '../../meeting', 'b1', { checked: true })).toThrow('no longer exists');
  expect(() => exportRewrite(m, saved, transcript, { format: 'srt', timestamps: true, speakers: true })).toThrow('Subtitles');
});

let fake: FakeOllama | undefined;
afterEach(() => { fake?.close(); fake = undefined; });
const model: Rewriter = { id: 'q', name: 'Qwen', ollama: 'qwen3.5:4b', digest: 'a'.repeat(64), bytes: 100, licence: { spdx: 'Apache-2.0', url: 'https://x.y' } };
const question = { system: 's', prompt: 'p', schema: { properties: {} }, temperature: 0, seed: 1, context: 8192, maxTokens: 10, signal: new AbortController().signal };

test.each(['http://127.0.0.1:11434', 'http://localhost:9000/'])('%s is on this computer', (a) => { expect(() => localAddress(a)).not.toThrow(); });
test.each(['https://ollama.com', 'http://192.168.1.5:11434', 'http://127.0.0.1.evil.com', 'http://127.0.0.1@evil.com', 'http://localhost:1/proxy?to=x', 'http://0.0.0.0:11434', 'https://localhost', 'ftp://localhost', ''])('%s is refused', (a) => { expect(() => new Ollama(a)).toThrow('Only an address on this computer'); });

test('only the exact, checked, local model is used', async () => {
  fake = await fakeOllama([{ name: 'qwen3.5:4b', digest: 'a'.repeat(64) }], () => ({ 1: 'नमस्ते' }));
  const o = new Ollama(fake.address);
  await o.allowed(model);
  expect(await o.ask(model, question)).toEqual({ 1: 'नमस्ते' });
  expect(fake.requests.at(-1)!.body).toMatchObject({ model: 'qwen3.5:4b', think: false, options: { num_ctx: 8192, temperature: 0 } });
  fake.models = [{ name: 'qwen3.5:4b', digest: 'b'.repeat(64) }];
  await expect(o.allowed(model)).rejects.toThrow('not the version');
  // Someone could give an online model a harmless name.
  fake.models = [{ name: 'qwen3.5:4b', digest: 'a'.repeat(64), remote_host: 'https://ollama.com' }];
  await expect(o.allowed(model)).rejects.toThrow('online model');
  fake.models = [{ name: 'qwen3.5:4b-other', digest: 'a'.repeat(64) }];
  expect(await o.states([model])).toEqual({ q: 'missing' });
});

test('cut-off and broken answers can be tried again; other errors and stopping cannot', async () => {
  let answer: unknown = '{"1": "half';
  fake = await fakeOllama([], () => answer);
  const o = new Ollama(fake.address);
  await expect(o.ask(model, question)).rejects.toBeInstanceOf(BadReply);
  answer = new Error('out of memory');
  await expect(o.ask(model, question)).rejects.toThrow('Ollama: out of memory');
  answer = new Promise(() => {});
  const stop = new AbortController(), asked = o.ask(model, { ...question, signal: stop.signal });
  setTimeout(() => stop.abort(new Error('Cancelled')), 50);
  await expect(asked).rejects.toThrow('Cancelled');
  fake.close();
  await expect(o.states([model])).rejects.toBeInstanceOf(OllamaMissing);
});
