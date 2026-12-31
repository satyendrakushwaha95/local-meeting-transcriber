/**
 * Speech models write an English word in a Hindi sentence sometimes as "payment" and sometimes as "पेमेंट". These keys
 * describe roughly how a word sounds, so both spellings can be recognised as one word. Vowels are left out, because
 * they differ most between the two spellings.
 */
const HINDI: Record<string, string> = {
  क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'z', झ: 'z', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n',
  प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', य: '', र: 'r', ल: 'l', व: 'v', श: 's', ष: 's', स: 's', ह: 'h',
};
/** Words with too few consonants for a reliable key, such as टीम and तुम. */
const SHORT = Object.fromEntries(Object.entries({
  api: 'एपीआई', app: 'ऐप एप ऍप', bug: 'बग', call: 'कॉल काल', chat: 'चैट', code: 'कोड', cost: 'कॉस्ट', data: 'डेटा डाटा', date: 'डेट', day: 'डे', deal: 'डील', demo: 'डेमो', file: 'फाइल फ़ाइल',
  go: 'गो', goal: 'गोल', idea: 'आइडिया', issue: 'इश्यू इशू', job: 'जॉब', lead: 'लीड', live: 'लाइव', mail: 'मेल', page: 'पेज', pay: 'पे', review: 'रिव्यू', role: 'रोल', room: 'रूम',
  sale: 'सेल', share: 'शेयर', show: 'शो', site: 'साइट', slow: 'स्लो', team: 'टीम', time: 'टाइम', tool: 'टूल', type: 'टाइप', user: 'यूजर यूज़र', value: 'वैल्यू', web: 'वेब', okay: 'ओके',
}).flatMap(([english, hindi]) => hindi.split(' ').map((h) => [h.normalize('NFC'), english])));
const SHORT_ENGLISH = new Set(Object.values(SHORT));
const VOWEL = /[aeiouy]/;

export const isHindi = (word: string): boolean => /[\u0900-\u097f]/.test(word);

/** One or more keys, or none when the word is too short to compare by sound. Two words sound alike when they share a key. */
export function soundKeys(word: string): string[] {
  const w = word.normalize('NFC').toLowerCase();
  if (isHindi(w)) return SHORT[w] ? [`0${SHORT[w]}`] : [hindiKey(w)].filter((k) => k.length > 2);
  if (!/^[a-z]+$/.test(w)) return [];
  return SHORT_ENGLISH.has(w) ? [`0${w}`] : englishKeys(w).filter((k) => k.length > 2);
}

function hindiKey(word: string): string {
  // A separate dot (nukta) under a letter only marks a close variant of it.
  const letters = [...word.normalize('NFD').replace(/\u093c/g, '')];
  return finish(letters.map((c, i) => {
    if (c === 'ं' || c === 'ँ') return /[पफबभ]/.test(letters[i + 1] ?? '') ? 'm' : 'n';
    return HINDI[c] ?? (i === 0 && /[\u0904-\u0914]/.test(c) ? 'a' : '');
  }).join(''));
}

/** English spelling is ambiguous: the g in "manager" sounds different from the g in "login". Every reading gets a key. */
function englishKeys(word: string): string[] {
  const w = word.replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/^(any|every|some)one$/, '$1van').replace(/gn(s?)$/, 'n$1').replace(/stion/g, 'sCn').replace(/[ts]ion/g, 'Sn').replace(/tch/g, 'C').replace(/ture/g, 'Cr').replace(/dg/g, 'Z').replace(/sch/g, 'sk').replace(/ph/g, 'f').replace(/sh/g, 'S').replace(/th/g, 't').replace(/ck/g, 'k').replace(/qu/g, 'kv').replace(/x/g, 'ks').replace(/gh/g, 'g');
  let keys = [''];
  for (let i = 0; i < w.length; i++) {
    const c = w[i]!, next = w[i + 1] ?? '', before = w[i - 1] ?? '';
    let sounds: string[];
    if (VOWEL.test(c)) sounds = [i === 0 && c !== 'y' ? 'a' : ''];
    else if (c === 'c' && next === 'h') { sounds = ['c', 'k']; i++; }
    else if (c === 'c') sounds = [/[eiy]/.test(next) ? 's' : 'k'];
    else if (c === 'g') sounds = /[eiy]/.test(next) ? ['g', 'z'] : ['g'];
    else if (c === 's') sounds = VOWEL.test(before) && VOWEL.test(next) || !next ? ['s', 'z'] : ['s'];
    else if (c === 'w') sounds = [VOWEL.test(next) ? 'v' : ''];
    else sounds = [({ C: 'c', S: 's', Z: 'z', j: 'z', q: 'k' } as Record<string, string>)[c] ?? c];
    keys = keys.length * sounds.length > 8 ? keys.map((k) => k + sounds[0]) : keys.flatMap((k) => sounds.map((s) => k + s));
  }
  return [...new Set(keys.map(finish))];
}

/** Doubled sounds count once, and an h inside a word is often silent. */
const finish = (key: string) => key.replace(/(?<=.)h/g, '').replace(/(.)\1+/g, '$1');

/** Words prepared for many comparisons. */
export interface Heard { word: string; hindi: boolean; keys: string[] }
export const heard = (word: string): Heard => ({ word, hindi: isHindi(word), keys: soundKeys(word) });

/** The same word, or the same word in the other script. Two words in one script are never the same just by sound. */
export const sameWord = (a: Heard, b: Heard): boolean => a.word === b.word || (a.hindi !== b.hindi && a.keys.some((k) => b.keys.includes(k)));

const LETTERS: Record<string, string> = {
  क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n',
  प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 's', ष: 's', स: 's', ह: 'h',
};
const VOWELS: Record<string, string> = { अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', '्': '' };

/** A word in plain Latin letters, vowels included, so short names such as रवि and Ravi can be compared. */
function latin(word: string): string {
  const letters = [...word.normalize('NFD').replace(/\u093c/g, '').toLowerCase()];
  const text = !isHindi(word) ? letters.join('').replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/ch/g, 'C').replace(/c/g, 'k').replace(/C/g, 'c').replace(/(?<=[skgjtdbp])h/g, '').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/w/g, 'v').replace(/z/g, 'j').replace(/x/g, 'ks').replace(/q/g, 'k')
    : letters.map((c, i) => {
      const next = letters[i + 1];
      if (c === 'ं' || c === 'ँ') return /[पफबभम]/.test(next ?? '') ? 'm' : 'n';
      return LETTERS[c] ? LETTERS[c] + (next === undefined || VOWELS[next] !== undefined && !/[\u0904-\u0914]/.test(next) ? '' : 'a') : VOWELS[c] ?? '';
    }).join('');
  return text.replace(/(.)\1+/g, '$1').replace(/(?<=.{3})[ae]$/, '');
}

/** The same name in the two scripts, allowing one different vowel, or a little more in a long name. */
export function sameName(a: string, b: string): boolean {
  if (isHindi(a) === isHindi(b)) return false;
  const x = latin(a), y = latin(b), allowed = Math.min(x.length, y.length) > 6 ? 2 : 1;
  if (x[0] !== y[0] || Math.abs(x.length - y.length) > allowed) return false;
  // Vowels are written more freely than consonants: Anita and Amit are two people.
  const cost = (c: string) => (VOWEL.test(c) ? 1 : 2);
  let row = [0];
  for (const c of y) row.push(row.at(-1)! + cost(c));
  for (const c of x) {
    const next = [row[0]! + cost(c)];
    for (let j = 0; j < y.length; j++) next.push(Math.min(row[j]! + (c === y[j] ? 0 : Math.max(cost(c), cost(y[j]!))), row[j + 1]! + cost(c), next[j]! + cost(y[j]!)));
    row = next;
  }
  return row[y.length]! <= allowed;
}
