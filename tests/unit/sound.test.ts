import { expect, test } from 'vitest';
import { compareTranscripts } from '../../src/core/compare.js';
import { mergeTracks } from '../../src/core/merge.js';
import { heard, sameWord, sameName } from '../../src/core/sound.js';
import { wordErrorRate } from '../../src/core/text.js';

const same = (a: string, b: string) => sameWord(heard(a), heard(b));

// Spellings that the models really produced, and other common ones.
test.each(`meeting मीटिंग, everyone एवरीवन, release रिलीज, release रिलीस, plan प्लान, discuss डिस्कस, server सर्वर, staging स्टेजिंग, page पेज, slow स्लो, customer कस्टमर, table टेबल, index इंडेक्स,
  payment पेमेंट, status स्टेटस, client क्लाइंट, testing टेस्टिंग, complete कंप्लीट, percent परसेंट, bugs बग्स, bugs बग्ज, refund रिफंड, invoice इनवॉइस, format फॉर्मेट, design डिज़ाइन, design डिजाइन, team टीम, help हेल्प,
  mobile मोबाइल, email ईमेल, marketing मार्केटिंग, campaign कैंपेन, action एक्शन, items आइटम्स, update अपडेट, share शेयर, budget बजट, manager मैनेजर, project प्रोजेक्ट, deadline डेडलाइन, database डेटाबेस, feature फीचर,
  technical टेक्निकल, login लॉगिन, schedule स्केड्यूल, report रिपोर्ट, company कंपनी, customer कस्टमर, question क्वेश्चन, production प्रोडक्शन, support सपोर्ट, strategy स्ट्रेटेजी, office ऑफिस, website वेबसाइट`.split(/,\s*/).map((p) => p.trim().split(' ')))('%s is %s', (english, hindi) => {
  expect(same(english!, hindi!)).toBe(true);
});

test('different words stay different', () => {
  for (const [a, b] of [['team', 'तुम'], ['page', 'पूजा'], ['call', 'कल'], ['meeting', 'मतलब'], ['test', 'तक'], ['payment', 'परमानेंट'], ['server', 'सरकार'], ['main', 'में'], ['bug', 'बाकी'], ['data', 'देता']]) expect([a, b, same(a!, b!)]).toEqual([a, b, false]);
  expect(same('meeting', 'mating')).toBe(false); // only the other script is compared by sound
  expect(same('80', '80')).toBe(true);
});

test('the script of a word is not an error, a difference or a way for an echo to hide', () => {
  const typed = 'कल payment gateway का testing complete होगा', spoken = 'कल पेमेंट गेटवे का टेस्टिंग कंप्लीट होगा';
  expect(wordErrorRate(typed, spoken)).toBeGreaterThan(0.5);
  expect(wordErrorRate(typed, spoken, true)).toBe(0);
  const [left, right] = [typed, spoken].map((text) => mergeTracks([{ track: 'others', startMs: 0, endMs: 3000, text }], 'off'));
  expect(compareTranscripts(left!, right!).some((r) => r.changed)).toBe(false);
  const merged = mergeTracks([{ track: 'others', startMs: 0, endMs: 3000, text: typed }, { track: 'me', startMs: 100, endMs: 3100, text: spoken }], 'medium');
  expect(merged.find((s) => s.track === 'me')!.echoOf).toBe(merged.find((s) => s.track === 'others')!.id);
});

test.each('राहुल Rahul,रवि Ravi,प्रिया Priya,अनीता Anita,अमित Amit,प्रिंस Prince,संजय Sanjay,दीपक Deepak,नेहा Neha,पूजा Pooja,श्रीनिवास Srinivas,मनमोहन Manmohan,विक्रम Vikram,ज़ोया Zoya'.split(','))('%s is one name', (pair) => {
  const [hindi, english] = pair.split(' ') as [string, string];
  expect(sameName(hindi, english)).toBe(true);
  expect(sameName(english, hindi)).toBe(true);
});
test.each('राहुल Rohit,रवि Raju,अनीता Amit,नेहा Nisha,संजय Sunil,दीपक Deepa Rahul'.split(','))('%s are two names', (pair) => { const [a, b] = pair.split(' ') as [string, string]; expect(sameName(a, b)).toBe(false); });
