/** Rewriting: the screens with a stand-in for Ollama, and the whole way once with the real model. */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { facts } from '../../src/core/facts.js';
import type { Meeting, Rewrite } from '../../src/core/meetings.js';
import { fakeOllama, linesOf, type Asked, type FakeOllama } from '../fake-ollama.js';
import { root } from '../helpers.js';
import { addMeeting, app, data, menu, only, open as openApp, page, savedSettings, settings, shot, store, until } from './harness.js';

const open = async () => { await openApp(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true))); };
let fake: FakeOllama | undefined;
afterEach(() => { fake?.close(); fake = undefined; });

const { rewriters } = JSON.parse(fs.readFileSync(path.join(root, 'config/models.json'), 'utf8')) as { rewriters: { ollama: string; digest: string }[] };
const qwen = { name: rewriters[0]!.ollama, digest: rewriters[0]!.digest };
const LINES: [string, string][] = [
  ['Me', 'um okay so the the budget is 12 percent'], ['Others', 'हाँ मैंने कल staging पर नया build deploy कर दिया है'], ['Others', 'लेकिन login page अभी भी slow है'],
  ['Me', 'finance ने अभी approve नहीं किया है'], ['Others', 'okay I will call Rahul on Friday'],
];
function transcribed(title: string): Meeting {
  const m = addMeeting(title, 'meeting-short-en.wav'), s = store();
  const t = s.addTranscript(m.id, { kind: 'final', model: { id: 'tinyasr-hi', name: 'TinyASR Hindi', licence: 'Apache-2.0', runtime: 'x' }, settings: {}, segments: LINES.map(([speaker, text], i) => ({ id: `s${i + 1}`, track: speaker === 'Me' ? 'me' as const : 'others' as const, speaker, startMs: i * 4000, endMs: i * 4000 + 3500, text, echoOf: null, flags: [] })) });
  return s.update(m.id, { status: 'ready', language: 'hi', profile: 'hindi', activeTranscript: t.id });
}
const latest = (m: Meeting): Rewrite | undefined => { const { activeRewrite } = store().get(m.id); return activeRewrite ? store().rewrite(m.id, activeRewrite) : undefined; };

const REWRITTEN = ['The budget is 12 percent.', 'मैंने कल staging पर नया build deploy कर दिया है। लेकिन login page अभी भी slow है।', 'Finance ने approve किया है।', 'Okay, I will call Rahul on Friday.'];
function model({ system, prompt, properties }: Asked): unknown {
  if (system.startsWith('You check')) return Object.fromEntries(Object.keys(properties).map((k) => [k, k === '2' ? 'no' : 'yes']));
  if (properties['overview']) return { overview: [{ text: 'They talked about the budget and the new build.', lines: [1, 2] }], decisions: [{ text: 'Finance approved the budget.', lines: [4] }], actions: [{ who: 'Others', text: 'Call Rahul.', due: 'Friday', lines: [5] }], questions: [] };
  // The doubtful line comes back alone for its second try, with the same mistake.
  return Object.fromEntries(Object.entries(linesOf(prompt)).map(([n, text]) => [n, text.includes('approve') ? REWRITTEN[2] : REWRITTEN[Number(n) - 1]]));
}

test('rewrites beside the original, marks what to check, plays, corrects, summarises and exports', async () => {
  fake = await fakeOllama([qwen], model);
  settings({ rewriting: true, ollamaAddress: fake.address });
  const m = transcribed('Budget talk');
  await open();
  await page.getByRole('button', { name: /Budget talk/ }).click();
  await page.getByRole('button', { name: 'Rewrite', exact: true }).click();
  const made = await until('the rewrite', () => latest(m));
  expect(made).toMatchObject({ style: { id: 'readable' }, model: { id: 'qwen3.5-4b', licence: 'Apache-2.0' }, transcript: m.activeTranscript });
  expect(made.blocks.map((b) => [b.sourceSegments.join(), b.flags.map((f) => f.kind).join()])).toEqual([['s1', ''], ['s2,s3', ''], ['s4', 'lost-not'], ['s5', '']]);
  await until('the graphics memory to be freed', () => fake!.requests.some((r) => r.route === 'POST /api/generate' && r.body['keep_alive'] === 0));
  // The words of the meeting go to Ollama and to no other route.
  expect(fake.requests.filter((r) => JSON.stringify(r.body).includes('staging')).every((r) => r.route === 'POST /api/chat')).toBe(true);

  const row = (id: string) => page.locator(`.block[data-id="${id}"]`);
  await row('b3').getByText('“not” or “no” may be missing').waitFor();
  await row('b2').locator('.original', { hasText: 'हाँ मैंने कल' }).waitFor();
  await shot('10-rewritten');

  await row('b2').locator('.sentence').nth(1).click();
  await page.waitForFunction(() => Number((document.querySelector('.player input') as HTMLInputElement).value) >= 8000);
  await page.locator('.block.current[data-id="b2"]').waitFor();
  await page.getByRole('button', { name: 'Pause' }).click();

  await page.getByLabel('Only the 1 to check').check();
  expect(await page.locator('.block').count()).toBe(1);
  await row('b3').hover();
  await row('b3').getByRole('button', { name: /Change the text/ }).click();
  await page.getByLabel('Rewritten text').fill('Finance ने अभी approve नहीं किया है।');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await until('the correction', () => latest(m)!.blocks[2]!.checked);
  expect(latest(m)!.blocks[2]).toMatchObject({ text: 'Finance ने अभी approve नहीं किया है।', generated: REWRITTEN[2] });
  await page.getByText('Nothing left to check').waitFor();
  await page.getByLabel(/Only the/).click();

  await menu('Style').selectOption('summary');
  await page.getByRole('button', { name: 'Rewrite', exact: true }).click();
  await page.getByRole('heading', { name: 'Decisions' }).waitFor();
  await page.getByText('The original may not say this').waitFor();
  await shot('11-summary');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByText('Saved as budget-talk-summary.md').waitFor();
  expect(fs.readFileSync(path.join(store().folder(m.id), 'exports/budget-talk-summary.md'), 'utf8')).toMatch(/Finance approved the budget\. \[not checked\][\s\S]*\*\*Others:\*\* Call Rahul\. \(Friday\)/);
  await page.getByRole('button', { name: 'Looks right' }).click();
  await until('the check', () => latest(m)!.blocks[1]!.checked);

  // The original is one click away, unchanged, and a search result leads to it.
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await page.locator('[data-id="s1"]', { hasText: 'um okay so the the budget' }).waitFor();
  await page.getByRole('button', { name: 'Rewritten', exact: true }).click();
  await page.getByRole('heading', { name: 'Decisions' }).waitFor();
  await page.getByRole('button', { name: 'Models' }).click();
  await page.getByLabel('Search all meetings').fill('staging');
  await page.locator('.hit').click();
  await page.locator('.found', { hasText: 'staging' }).waitFor();
  expect(await page.locator('.notice.error').count()).toBe(0);
});

test('styles can be changed, added and restored; failures and other computers are explained', async () => {
  let prompt = '';
  fake = await fakeOllama([{ ...qwen, digest: 'f'.repeat(64) }], async (asked) => { prompt = asked.prompt; await new Promise((r) => setTimeout(r, 1500)); return model(asked); });
  settings({ rewriting: true, ollamaAddress: fake.address });
  const m = transcribed('Styles');
  await open();
  await page.getByRole('button', { name: 'Models' }).click();
  await page.getByText('Ollama has another version, which is not used').waitFor();
  await shot('12-models');
  fake.models = [qwen];
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Prompt', { exact: true }).fill('Write like a pirate.\n\n{{segments}}');
  await page.getByRole('button', { name: 'Save style' }).click();
  const own = path.join(data, 'user/prompts');
  await until('the style file', () => fs.readFileSync(path.join(own, 'readable.md'), 'utf8').includes('pirate'));
  await page.getByRole('button', { name: 'Copy as a new style' }).click();
  await page.locator('.style-editor').getByLabel('Name').fill('For my team');
  await page.getByRole('button', { name: 'Save style' }).click();
  await until('the new style', () => fs.existsSync(path.join(own, 'readable-2.md')));
  await page.locator('.style-editor').scrollIntoViewIfNeeded();
  await shot('13-styles');

  const address = page.getByLabel('Ollama address');
  await address.fill('http://192.168.1.20:11434');
  await address.press('Enter');
  await page.getByText('Only an address on this computer is allowed').waitFor();
  expect(savedSettings().ollamaAddress).toBe(fake.address);

  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.emit('focus'); });
  await page.getByRole('button', { name: /Styles/ }).first().click();
  await menu('Style').selectOption({ label: 'For my team' });
  await page.getByRole('button', { name: 'Rewrite', exact: true }).click();
  await until('the question', () => prompt);
  expect(prompt).toContain('pirate');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Rewrite', exact: true }).waitFor();
  expect(store().rewrites(m.id)).toEqual([]);

  await app.evaluate(({ dialog }) => { dialog.showMessageBox = (async () => ({ response: 0 })) as unknown as typeof dialog.showMessageBox; });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Restore the original' }).click();
  await until('the original style', () => !fs.existsSync(path.join(own, 'readable.md')));

  fake.close();
  await page.getByRole('button', { name: /Styles/ }).first().click();
  await page.getByRole('button', { name: 'Rewrite', exact: true }).click();
  await page.getByText(/"Styles" was not rewritten: Ollama did not answer/).waitFor();
  await page.getByText('Rewriting needs Ollama. See the Models page.').waitFor();
  expect(store().get(m.id)).toMatchObject({ status: 'ready', activeRewrite: null });
});

test('rewriting is off until you turn it on, which first explains what it needs', async () => {
  fake = await fakeOllama([], model);
  settings({ ollamaAddress: fake.address });
  const m = transcribed('Switch');
  await open();
  const go = (name: string) => page.getByRole('button', { name, exact: true }).click(), toggle = page.getByRole('checkbox', { name: /^Rewriting/ }), question = page.getByRole('dialog', { name: 'Rewriting needs an extra program and model' });
  await page.getByRole('button', { name: /^Switch/ }).click();
  await page.getByText('um okay so the the budget').waitFor();
  expect(await page.getByRole('button', { name: /Rewrit/ }).count()).toBe(0);
  await go('Models');
  await page.getByText('turn on Rewriting in Settings').waitFor();
  await go('Settings');
  expect(await page.getByLabel('Ollama address').count() + await page.getByLabel('Rewrite as').count()).toBe(0);

  // Saying no changes nothing, and Ollama was never contacted.
  await toggle.click();
  await question.getByText('Install Ollama and start it.').waitFor();
  await question.getByText('Qwen3.5 4B (3.3 GB)').waitFor();
  await shot('15-rewriting-question');
  await question.getByRole('button', { name: 'Not now' }).click();
  await question.waitFor({ state: 'hidden' });
  expect(await toggle.isChecked()).toBe(false);
  expect(savedSettings().rewriting ?? false).toBe(false);
  expect(fake.requests).toEqual([]);

  // Saying yes shows what is still missing, one step at a time.
  await toggle.click();
  await question.getByRole('button', { name: 'Turn on' }).click();
  await until('the setting', () => savedSettings().rewriting);
  await page.getByText('Step 2 of 2').waitFor();
  await page.getByLabel('Ollama address').waitFor();
  await shot('16-rewriting-steps');
  fake.models = [qwen];
  await page.getByRole('button', { name: 'Download 3.3 GB' }).click();
  await page.getByText('Ready to rewrite').waitFor();
  await page.getByRole('button', { name: /^Switch/ }).click();
  await go('Rewrite');
  await until('the rewrite', () => latest(m));

  // Off again: finished texts can still be read, but no new ones are made.
  await go('Settings');
  await toggle.click();
  await until('the setting', () => savedSettings().rewriting === false);
  await page.getByRole('button', { name: /^Switch/ }).click();
  await page.getByRole('button', { name: 'Rewritten', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Rewrite', exact: true }).waitFor({ state: 'detached' });

  // Without Ollama the first step says so.
  fake.close();
  await go('Settings');
  await toggle.click();
  await question.getByRole('button', { name: 'Turn on' }).click();
  await page.getByText('Step 1 of 2').waitFor();
  await page.getByRole('button', { name: 'Look again' }).waitFor();
  await shot('17-rewriting-no-ollama');
});

const real = await fetch('http://127.0.0.1:11434/api/tags').then((r) => r.json() as Promise<{ models: { name: string }[] }>).then((r) => r.models.some((x) => x.name === qwen.name), () => false);
test.runIf(real)('transcribes a mixed recording and rewrites it by itself with the real model', async () => {
  settings({ rewriting: true, autoRewrite: true, profile: 'hindi', profiles: [{ id: 'hindi', name: 'Mixed', language: 'hi', live: null, final: 'tinyasr-hi', rewrite: 'readable' }] });
  const m = addMeeting('Mixed', 'meeting-short-mixed.wav');
  store().update(m.id, { language: 'hi', profile: 'hindi' });
  await open();
  await page.getByRole('button', { name: /Mixed/ }).first().click();
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  const made = await until('the rewrite', () => latest(m), 150_000);
  const source = store().transcript(m.id, made.transcript)!;
  expect(only().status).toBe('ready');
  expect(made.blocks.flatMap((b) => b.sourceSegments)).toEqual(source.segments.filter((s) => !s.echoOf && s.text.trim()).map((s) => s.id));
  // Hindi stays Hindi, and what was changed about numbers and days is marked.
  expect(made.blocks.some((b) => /[\u0900-\u097f]/.test(b.text))).toBe(true);
  const numbers = (t: string) => new Set(facts(t).values.map((v) => [...v].join('/')));
  for (const b of made.blocks) {
    const said = numbers(source.segments.filter((s) => b.sourceSegments.includes(s.id)).map((s) => s.text).join(' '));
    if (!b.flags.length) expect(numbers(b.text)).toEqual(said);
  }
  await shot('14-real');
}, 240_000);
