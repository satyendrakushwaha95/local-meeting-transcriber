import { heard, isHindi, sameName, sameWord } from './sound.js';

/**
 * Finds the numbers, dates and "not"s in a text, in English and Hindi, so a rewrite can be compared with what was said.
 * A fact is a short label such as "15000" or "monday"; "पंद्रह हज़ार", "15 thousand" and "15,000" all give "15000".
 */
export interface Facts { values: Set<string>[]; negations: number }

// Dots under letters and the two nasal signs are written inconsistently, so they are made equal first.
const plain = (word: string) => word.normalize('NFD').replace(/\u093c/g, '').replace(/ँ/g, 'ं').normalize('NFC').toLowerCase();
const table = (text: string, first = 0) => text.trim().split(/\s+/).flatMap((spellings, i) => spellings.split('/').map((s) => [plain(s), i + first] as const));

const SMALL = new Map<string, number>([
  ...table('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'),
  ...table('twenty thirty forty fifty sixty seventy eighty ninety').map(([w, i]) => [w, 20 + i * 10] as const),
  ...table('third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth', 3), ['thirtieth', 30],
  ...table(`शून्य एक दो तीन चार पांच छह/छः/छे सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह/पन्द्रह/पंद्रा सोलह सत्रह अठारह/अट्ठारह उन्नीस
    बीस इक्कीस बाईस/बाइस तेईस/तेइस चौबीस पच्चीस छब्बीस सत्ताईस/सत्ताइस अट्ठाईस/अठाईस/अट्ठाइस उनतीस/उन्तीस तीस इकतीस/इकत्तीस बत्तीस तैंतीस/तेंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस
    चालीस इकतालीस बयालीस तैंतालीस/तेतालीस चवालीस/चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन/तिरेपन चौवन पचपन छप्पन सत्तावन अट्ठावन/अठावन उनसठ
    साठ इकसठ बासठ तिरसठ/तिरेसठ चौंसठ/चौसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी/उन्यासी
    अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी/अठासी नवासी नब्बे इक्यानवे/इक्यानबे बानवे/बानबे तिरानवे/तिरानबे चौरानवे/चौरानबे पचानवे/पंचानवे/पंचानबे छियानवे/छियानबे सत्तानवे/सत्तानबे अट्ठानवे/अठानवे/अट्ठानबे निन्यानवे/निन्यानबे`),
  ['डेढ', 1.5], ['ढाई', 2.5],
]);
const ORDINALS: Record<string, number> = { first: 1, second: 2 };
const LARGE = new Map<string, number>(Object.entries({
  hundred: 100, सौ: 100, thousand: 1000, हजार: 1000, k: 1000, lakh: 1e5, lakhs: 1e5, lac: 1e5, लाख: 1e5, million: 1e6, मिलियन: 1e6, crore: 1e7, crores: 1e7, करोड: 1e7, billion: 1e9, अरब: 1e9,
}));
const DAYS = new Map<string, string[]>(Object.entries({
  monday: 'mon सोमवार मंडे', tuesday: 'tue tues मंगलवार ट्यूजडे', wednesday: 'wed बुधवार वेडनेसडे वेन्सडे', thursday: 'thu thurs गुरुवार गुरूवार बृहस्पतिवार वीरवार थर्सडे', friday: 'fri शुक्रवार फ्राइडे', saturday: 'शनिवार सैटरडे', sunday: 'रविवार इतवार संडे',
  january: 'jan जनवरी', february: 'feb फरवरी', march: 'मार्च', april: 'apr अप्रैल', june: 'जून', july: 'जुलाई', august: 'aug अगस्त', september: 'sep sept सितंबर सितम्बर', october: 'oct अक्टूबर अक्तूबर', november: 'nov नवंबर नवम्बर', december: 'dec दिसंबर दिसम्बर',
  today: 'आज tonight', tomorrow: '', yesterday: '',
}).flatMap(([name, others]) => [name, ...others.split(' ').filter(Boolean)].map((w) => [plain(w), [name]] as const)));
DAYS.set('कल', ['tomorrow', 'yesterday']); // Hindi has one word for both
const NEGATIVE = new Set(`not no never without neither nor nobody nothing none cannot cant dont wont didnt isnt doesnt arent wasnt werent havent hasnt hadnt shouldnt wouldnt couldnt mustnt neednt
  नहीं नही मत बिना न`.split(/\s+/).map(plain));
/** "No, they have not" says it twice but means it once. */
const ANSWER = new Set(['no', 'नहीं', 'नही'].map(plain));

const tokens = (text: string) => (text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[’']/g, '').replace(/(?<=\d),(?=\d)/g, '')
  .match(/\d+(?:\.\d+)?|[\p{L}\p{M}]+/gu) ?? []);

export function facts(text: string): Facts {
  const values: Set<string>[] = [];
  let negations = 0, answered = -9, total = 0, current: number | undefined, half = false, day = false;
  const finish = () => {
    if (current !== undefined || total) {
      const n = total + (current ?? 0) + (half ? 0.5 : 0);
      if (n !== 1 || day) values.push(new Set([String(n)])); // "one" and "एक" mostly mean "a"
    }
    total = 0; current = undefined; half = false; day = false;
  };
  let before = '';
  for (const [i, raw] of tokens(text.replace(/\bthis (?=morning|afternoon|evening)/gi, 'today ')).entries()) {
    const word = plain(raw), digits = /^\d/.test(raw), previous = before;
    before = word;
    // Alone, "first" and "second" are mostly not dates.
    const dated = current === 20 || current === 30 || DAYS.has(previous);
    const n = digits ? Number(raw) : dated && ORDINALS[word] || SMALL.get(word), large = LARGE.get(word);
    if (n !== undefined) {
      // "twenty five" is one number; "three four days" is two.
      const joins = current !== undefined && !digits && n > 0 && (current % 100 === 0 ? n < 100 : current % 10 === 0 && current % 100 >= 20 && n < 10);
      if (joins) current! += n; else { if (current !== undefined) finish(); current = n; day = !!ORDINALS[word]; }
      continue;
    }
    if (large && (large > 1000 || word !== 'k' || current !== undefined)) {
      if (large === 100) current = (current ?? 1) * 100; else { total += ((current ?? 1) + (half ? 0.5 : 0)) * large; current = undefined; half = false; }
      continue;
    }
    if (word === 'and' && current !== undefined && current % 100 === 0) continue;
    if (/^(th|st|nd|rd)$/.test(word) && current !== undefined) continue;
    finish();
    if (word === 'साढे') { half = true; continue; }
    const named = DAYS.get(word);
    // "march" and "sat" are also ordinary words, so March needs its capital letter.
    if (named && (word !== 'march' || raw[0] === 'M' && i > 0)) values.push(new Set(named));
    if (NEGATIVE.has(word)) {
      if (i - answered > 4) negations++;
      answered = ANSWER.has(word) ? i : -9;
    }
  }
  finish();
  return { values, negations };
}

const share = (a: Set<string>, b: Set<string>) => [...a].some((v) => b.has(v));
const missing = (from: Facts, to: Facts) => [...new Set(from.values.filter((v) => !to.values.some((o) => share(v, o))).map((v) => [...v][0]!))];

/** unsupported: a second look found that the cited lines do not say it. failed: the model gave nothing usable, so the original words are shown. */
export const FLAG_KINDS = ['new-fact', 'lost-fact', 'lost-not', 'new-not', 'new-name', 'lost-name', 'new-word', 'length', 'language', 'unsupported', 'failed'] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];
export interface Flag { kind: FlagKind; detail: string }

const split = (text: string) => text.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

const ORDINARY = /^(?:I|we|you|he|she|it|they|this|that|these|those|there|here|the|a|an|who|what|which|one|everyone|someone|nobody|yes|no|only|all|both|speaker|participants?|team|work|testing)$/i;

/** Words written with a capital inside a sentence, which are mostly names and terms. */
function names(text: string): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.?!।:\n])\s+/)) for (const [i, w] of [...sentence.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].entries()) {
    // Every sentence starts with a capital, so there only "Rahul will" and the like count.
    const starts = i === 0 && !ORDINARY.test(w[0]) && /^\s+(?:will|is|has|had|was|said|says|asked|needs|wants|and|to|can|should|agreed|confirmed)\b/.test(sentence.slice(w.index + w[0].length));
    if ((i > 0 || starts) && /^[A-Z]/.test(w[0]) && !/^(?:AM|PM|OK)$/.test(w[0]) && w[0] !== 'I' && !DAYS.has(plain(w[0])) && w[0].length > 1 && !(w[0] === 'Me' || w[0] === 'Others')) out.push(w[0]);
  }
  return [...new Set(out)];
}

const known = (word: string, inText: readonly string[]) => {
  const w = heard(word.toLowerCase()), stem = w.word.replace(/s$/, '');
  return inText.some((o) => { const h = heard(o.toLowerCase()); return sameWord(w, h) || sameName(word, o) || h.word.replace(/s$/, '') === stem; });
};

/** Hindi words that a tidy sentence may need although nobody said them. */
const COMMON = new Set(`है हैं था थे थी थीं हूं हो होगा होगी होंगे रहा रही रहे गया गयी गई गए कर करके करना करने किया और या पर पे में को का की के से ने तक लिए यह वह ये वो इस उस इन उन इसे उसे इसका उसका इसके उसके
  कि तो भी ही अगर लेकिन क्योंकि इसलिए जब तब यहां वहां हम हमें हमारा हमारे हमारी मैं मुझे मैंने मेरा मेरी मेरे आप आपको आपने तुम तुम्हें तुमने उन्होंने उन्हें कुछ सब बाद पहले साथ जो जिस जैसे वाला वाली वाले चाहिए लगभग अभी समय`.split(/\s+/).map(plain));
/** Names have no capital letter in Hindi, so any word that nobody said is worth a look. Another ending of the same word is fine. */
function related(word: string, said: readonly string[]): boolean {
  const w = plain(word), start = w.slice(0, Math.max(2, Math.ceil(w.length * 0.6)));
  return said.some((s) => plain(s).startsWith(start)) || known(word, said);
}

export interface CheckOptions {
  /** In a summary leaving things out is the purpose, so only additions are checked. */
  summary: boolean;
  /** The style changes the language, so words and lengths cannot be compared. */
  translated: boolean;
  vocabulary: readonly string[];
}

/** What a person should look at in a rewritten passage. An empty list does not prove that it is right. */
export function check(source: string, output: string, { summary, translated, vocabulary }: CheckOptions): Flag[] {
  const flags: Flag[] = [], from = facts(source), to = facts(output), said = [...split(source), ...vocabulary.flatMap(split)], written = split(output);
  for (const v of missing(to, from)) flags.push({ kind: 'new-fact', detail: v });
  if (!summary) for (const v of missing(from, to)) flags.push({ kind: 'lost-fact', detail: v });
  if (!summary && to.negations < from.negations) flags.push({ kind: 'lost-not', detail: '' });
  if (to.negations > from.negations && !from.negations) flags.push({ kind: 'new-not', detail: '' });
  for (const n of names(output)) if (!known(n, said)) flags.push({ kind: 'new-name', detail: n });
  if (!summary) for (const n of names(source)) if (!known(n, written)) flags.push({ kind: 'lost-name', detail: n });
  if (!summary && !translated) {
    const before = split(source).length, after = written.length, hindi = (w: string[]) => w.filter(isHindi).length / Math.max(1, w.length);
    if (before >= 8 && (after < before * 0.4 || after > before * 1.6)) flags.push({ kind: 'length', detail: `${before} → ${after}` });
    for (const w of new Set(written)) if (isHindi(w) && w.length > 2 && !COMMON.has(plain(w)) && !NEGATIVE.has(plain(w)) && SMALL.get(plain(w)) === undefined && !related(w, said)) flags.push({ kind: 'new-word', detail: w });
    if (before >= 5 && Math.abs(hindi(split(source)) - hindi(written)) > 0.35) flags.push({ kind: 'language', detail: hindi(written) > 0.5 ? 'hi' : 'en' });
  }
  return flags;
}
