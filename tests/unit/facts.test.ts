import { expect, test } from 'vitest';
import { check, facts } from '../../src/core/facts.js';

const values = (text: string) => facts(text).values.map((v) => [...v][0]);

test.each<[string, string[]]>([
  ['the 15th of January', ['15', 'january']],
  ['पंद्रह हज़ार रुपये', ['15000']], ['15 हजार', ['15000']], ['₹15,000', ['15000']], ['1,50,000', ['150000']], ['डेढ़ लाख', ['150000']], ['साढ़े तीन घंटे', ['3.5']], ['साढ़े तीन लाख', ['350000']],
  ['twenty five percent', ['25']], ['two hundred and fifty', ['250']], ['three thousand five hundred', ['3500']], ['three four days', ['3', '4']], ['50k', ['50000']], ['१६ GB', ['16']], ['16GB', ['16']], ['version 2.5', ['2.5']],
  ['अस्सी percent', ['80']], ['सोमवार और Friday', ['monday', 'friday']], ['one bug, एक bug', []], ['we march on', []], ['since March', ['march']], ['the twenty second at the latest', ['22']], ['twenty-first of May, the thirtieth', ['21', '30']], ['on March first or fourteenth', ['march', '1', '14']], ['the first thing, wait a second', []], ['8 to 12', ['8', '12']],
])('%s', (text, expected) => { expect(values(text)).toEqual(expected); });

const rewrite = { summary: false, translated: false, vocabulary: [] }, summary = { ...rewrite, summary: true };
const kinds = (a: string, b: string, options = rewrite) => check(a, b, options).map((f) => `${f.kind} ${f.detail}`);

test('an honest rewrite has no flags', () => {
  expect(kinds('yeah the 15th but but Priya said the invoice module is not finished yet', 'Yes, the 15th, but Priya said the invoice module is not finished yet.')).toEqual([]);
  expect(kinds('testing लगभग अस्सी percent हो गई है, दो bugs बाकी हैं', 'Testing लगभग 80% हो गई है, 2 bugs बाकी हैं।')).toEqual([]);
  expect(kinds('we can’t go above 8', 'We cannot go above 8.')).toEqual([]);
  expect(kinds('मैं कल सुबह तक update share कर दूँगी', 'I will share the update by tomorrow morning.', { ...rewrite, translated: true })).toEqual([]);
});

test.each<[string, number]>([['no they have not approved it', 1], ['नहीं नहीं वो नहीं आएगा', 1], ["we can't do it and Rahul will not either", 2], ['date मत बताना', 1], ['शुरू हो रहा है ना', 0]])('%s says no %i times', (text, times) => { expect(facts(text).negations).toBe(times); });

test.each<[string, string, string]>([
  ['it is the 15th', 'It is the 16th.', 'new-fact 16,lost-fact 15'],
  ['करीब पंद्रह हज़ार रुपये', 'करीब 50,000 रुपये', 'new-fact 50000,lost-fact 15000'],
  ['finance ने approve नहीं किया है', 'Finance ने approve किया है।', 'lost-not '],
  ['the bank approved it', 'The bank has not approved it.', 'new-not '],
  ['release it by Friday', 'Release it by Monday.', 'new-fact monday,lost-fact friday'],
  ['ask Rahul about it', 'Ask Rohit about it.', 'new-name Rohit,lost-name Rahul'],
  ['the invoice is wrong when an order has many items', 'Wrong.', 'length 10 → 1'],
  ['मैंने कल नया build deploy कर दिया है', 'I deployed the new build yesterday.', 'language en'],
])('%s → %s', (a, b, expected) => { expect(kinds(a, b).join()).toBe(expected); });

test('a summary may leave things out but not add any', () => {
  expect(kinds('the client wants 12 percent and I said not above 8', 'The client was told no more than 8 percent.', summary)).toEqual([]);
  expect(kinds('the client wants a discount', 'The client wants a 10 percent discount from Rahul.', summary)).toEqual(['new-fact 10', 'new-name Rahul']);
  expect(kinds('राहुल bank को call करेगा', 'Rahul will call the bank.', summary)).toEqual([]);
});
