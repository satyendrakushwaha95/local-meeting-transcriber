import fs from 'node:fs';
import path from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { MeetingStore } from '../../src/core/meetings.js';
import { SearchIndex } from '../../src/core/search.js';
import { temporaryFolder } from '../helpers.js';

function setup() {
  const dir = temporaryFolder(), file = path.join(dir, 'search.db'), store = new MeetingStore(path.join(dir, 'meetings'));
  const open = () => { const index = new SearchIndex(file); onTestFinished(() => { try { index.close(); } catch { /* closed by the test */ } }); return index; };
  const add = (title: string, ...lines: string[]) => {
    const { id } = store.create({ title, language: 'en', tracks: [{ id: 'me' }] });
    const say = (texts: string[]) => {
      const t = store.addTranscript(id, { kind: 'final', model: { id: 'm', name: 'M', licence: 'MIT', runtime: 'x' }, settings: {}, segments: texts.map((text, i) => ({ id: `s${i}`, track: 'me' as const, speaker: 'Me', startMs: i * 1000, endMs: i * 1000 + 900, text: text.replace('ECHO ', ''), echoOf: text.startsWith('ECHO') ? 's0' : null, flags: [] })) });
      store.update(id, { activeTranscript: t.id });
    };
    if (lines.length) say(lines);
    return { id, say };
  };
  return { file, store, open, add };
}
const titles = (index: SearchIndex, query: string) => index.search(query).map((r) => r.title).sort();

test('finds words in text and titles, with the beginning of a word being enough', async () => {
  const { store, open, add } = setup(), index = open();
  add('Release plan', 'We fix the invoice module on Wednesday', 'Nothing else');
  add('Invoice review', 'Hello');
  add('हिन्दी बैठक', 'हम हिन्दी में release plan पर बात कर रहे हैं');
  await index.sync(store);
  expect(titles(index, 'INVOI')).toEqual(['Invoice review', 'Release plan']);
  expect(index.search('invoice module')).toMatchObject([{ title: 'Release plan', hits: [{ segmentId: 's0', startMs: 0, text: 'We fix the \u0001invoice\u0002 \u0001module\u0002 on Wednesday' }] }]);
  expect(index.search('हिन्दी')[0]!.hits).toHaveLength(1);
  expect(index.search('न्दी')).toEqual([]);
  expect(titles(index, 'module hello')).toEqual([]);
});

test('finds a word in either script', async () => {
  const { store, open, add } = setup(), index = open();
  add('Latin', 'कल payment gateway की testing है', 'तुम team से बात करो');
  add('Hindi', 'कल पेमेंट गेटवे की टेस्टिंग है', 'तुम टीम से बात करो');
  add('मार्केटिंग प्लान', 'कुछ नहीं');
  await index.sync(store);
  for (const query of ['payment', 'पेमेंट', 'payment gateway', 'पेमेंट testing', 'team']) expect([query, titles(index, query)]).toEqual([query, ['Hindi', 'Latin']]);
  expect(index.search('payment').find((r) => r.title === 'Hindi')!.hits[0]!.text).toBe('कल \u0001पेमेंट\u0002 गेटवे की टेस्टिंग है');
  expect(index.search('team').find((r) => r.title === 'Hindi')!.hits[0]!.text).toBe('तुम \u0001टीम\u0002 से बात करो');
  expect(titles(index, 'marketing')).toEqual(['मार्केटिंग प्लान']);
  expect(titles(index, 'mating')).toEqual([]);
});

test.each(['"', '*', 'AND OR NOT', 'a" OR "b', '(text:', '-', '   ', 'NEAR(a b)'])('the query %j is only ever text', async (query) => {
  const { store, open, add } = setup(), index = open();
  add('Meeting', 'plain words');
  await index.sync(store);
  expect(index.search(query)).toEqual([]);
});

test('follows new versions, new titles and deleted meetings, and leaves echoes out', async () => {
  const { store, open, add } = setup(), index = open();
  const a = add('First', 'old wording', 'ECHO echoed phrase'), b = add('Second', 'old wording');
  await index.sync(store);
  expect(titles(index, 'wording')).toEqual(['First', 'Second']);
  expect(index.search('echoed')).toEqual([]);
  a.say(['corrected text']);
  fs.rmSync(store.folder(b.id), { recursive: true });
  store.update(a.id, { title: 'Renamed' });
  await index.sync(store);
  expect(titles(index, 'wording')).toEqual([]);
  expect(titles(index, 'corrected')).toEqual(['Renamed']);
  expect(titles(index, 'first')).toEqual([]);
});

test('is rebuilt from the folders when the database is damaged or from another version', async () => {
  const { file, store, open, add } = setup();
  add('Kept', 'still findable');
  const first = open();
  await first.sync(store);
  first.close();
  for (const damage of [() => fs.writeFileSync(file, 'this is not a database at all, but long enough to be looked at'.repeat(20)), () => fs.truncateSync(file, 5000)]) {
    damage();
    const again = open();
    await again.sync(store);
    expect(titles(again, 'findable')).toEqual(['Kept']);
    again.close();
  }
});

test('stays fast with 500 meetings of 200 lines', async () => {
  const { store, open, add } = setup(), index = open();
  for (let i = 0; i < 500; i++) add(`Meeting ${i}`, ...Array.from({ length: 200 }, (_, n) => `line ${n} about the budget and topic${i} with some more ordinary words in it`));
  let began = performance.now();
  await index.sync(store);
  const build = performance.now() - began;
  began = performance.now();
  await index.sync(store);
  const unchanged = performance.now() - began;
  began = performance.now();
  expect(index.search('budget')).toHaveLength(50); // the newest 50 are shown
  const search = performance.now() - began;
  console.log(`500 meetings: built in ${Math.round(build)} ms, checked in ${Math.round(unchanged)} ms, searched in ${Math.round(search)} ms`);
  expect(search).toBeLessThan(500);
}, 120_000);
