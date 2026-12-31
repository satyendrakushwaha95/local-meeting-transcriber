/** The first start, rules for old audio, and whether everyone can use the app. Uses Chromium's artificial microphone. */
import fs from 'node:fs';
import path from 'node:path';
import type { AxeResults } from 'axe-core';
import { expect, test } from 'vitest';
import { fixture, root } from '../helpers.js';
import { addMeeting, app, audioFiles, BIN, data, menu, open, page, savedSettings, settings, shot, store, until } from './harness.js';

const FAKE = '--use-fake-device-for-media-stream';
const choose = (folder: string) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as unknown as typeof dialog.showOpenDialog; }, folder);

/** Problems found by axe, a common accessibility checker, on what is shown now. */
async function problems(): Promise<string[]> {
  await page.evaluate(fs.readFileSync(path.join(root, 'node_modules/axe-core/axe.min.js'), 'utf8'));
  const { violations } = await page.evaluate(() => (globalThis as unknown as { axe: { run(): Promise<AxeResults> } }).axe.run());
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)} ${n.any.map((a) => a.message).join('; ').slice(0, 160)}`));
}
async function check(where: string, found: string[]): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    found.push(...(await problems()).map((p) => `${where}, ${colorScheme}: ${p}`));
  }
}
/** Text that is cut off or pushed out of the window. */
const overflows = () => page.evaluate(() => [...(document.documentElement.scrollHeight > innerHeight + 1 ? ['a second scrollbar'] : []), ...[...document.querySelectorAll('main, .setup')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.scrollWidth} > ${e.clientWidth}: ${[...e.querySelectorAll('*')].filter((c) => c.getBoundingClientRect().right > e.getBoundingClientRect().left + e.clientWidth + 1).slice(0, 4).map((c) => c.outerHTML.slice(0, 90)).join(' | ')}`)]);

test('the first start checks folder, sound and models, with the keyboard alone', async () => {
  const before = process.env['OneDrive'];
  process.env['OneDrive'] = data;
  try {
    fs.mkdirSync(path.join(data, 'empty'));
    settings({ setupDone: false, modelsFolder: path.join(data, 'empty') });
    await open(FAKE);
  } finally { if (before === undefined) delete process.env['OneDrive']; else process.env['OneDrive'] = before; }
  await page.getByRole('heading', { name: 'Set up Meeting Transcriber' }).waitFor();
  await page.getByText('This folder is inside OneDrive').waitFor();
  expect(await page.getByRole('button', { name: 'Record' }).count()).toBe(0);
  const found: string[] = [];
  await check('setup', found);
  await shot('20-setup');

  const press = async (name: string | RegExp, key = 'Enter') => {
    const target = page.getByRole('button', { name }).or(page.getByRole('checkbox', { name })).first();
    for (let i = 0; i < 40 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
    expect(await target.evaluate((e) => e === document.activeElement), `${name} can be reached with Tab`).toBe(true);
    await page.keyboard.press(key);
  };
  const outside = fs.mkdtempSync(path.join(path.dirname(data), 'transcriber-app-meetings-'));
  try {
    await choose(outside);
    await press('Change meetings folder');
    await page.getByText('This folder is inside OneDrive').waitFor({ state: 'detached' });

    await press('Test microphone and sound');
    await page.getByText('✓ Your microphone works').waitFor();
    await press('Play test sound');
    await check('sound test', found);
    await shot('21-sound-test');
    expect(fs.readdirSync(outside)).toEqual([]);
    await press('Stop test');
    await page.getByRole('button', { name: 'Test microphone and sound' }).waitFor();
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);

    // Both need the voice model. English also needs two speech models. Hindi needs one, and becomes the profile that is offered.
    await page.getByRole('button', { name: /^Download 1\.\d GB|^Download \d+ MB/ }).first().waitFor();
    await press('English', 'Space');
    await until('the Hindi profile', () => savedSettings().profile === 'hindi');
    expect(await page.locator('.models.small').first().locator('li').count()).toBe(2);
    await press('English', 'Space');
    await choose(path.join(root, 'models'));
    await press('Use models from a folder…');
    await page.getByText('✓ Ready to transcribe').waitFor();
    await press('Start using the app');
    await page.getByRole('heading', { name: 'No meetings yet' }).waitFor();
    await until('the setting', () => savedSettings().setupDone);
    expect(found).toEqual([]);
  } finally { fs.rmSync(outside, { recursive: true, force: true }); }
});

test('old audio goes to the Recycle Bin when you ask for it, and the text stays', async () => {
  settings({});
  const ids = ['Kept', 'Old', 'New'].map((title) => {
    const m = addMeeting(title, 'meeting-short-en.wav'), file = path.join(store().folder(m.id), 'transcripts');
    const t = store().addTranscript(m.id, { kind: 'final', model: { id: 'x', name: 'X', licence: 'MIT', runtime: 'x' }, settings: {}, segments: [{ id: 's0001', track: 'others', speaker: 'Others', startMs: 0, endMs: 4000, text: `Words of ${title}`, echoOf: null, flags: [] }] });
    if (title !== 'New') fs.writeFileSync(path.join(file, `${t.id}.json`), JSON.stringify({ ...t, createdAt: '2026-01-01T10:00:00+05:30' }));
    store().update(m.id, { status: 'ready', activeTranscript: t.id });
    return m.id;
  }) as [string, string, string];
  await open();
  await app.evaluate(({ dialog, shell }) => {
    const asked = globalThis as unknown as { asked: string[]; trashed: string[]; answer: number };
    Object.assign(asked, { asked: [], trashed: [], answer: 1 });
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => { asked.asked.push(o.message); return { response: asked.answer }; }) as unknown as typeof dialog.showMessageBox;
    shell.trashItem = async (p) => { asked.trashed.push(p); process.getBuiltinModule('node:fs').renameSync(p, `${p}.bin`); }; // the real Recycle Bin is left alone
  });
  const answer = (n: number) => app.evaluate((_e, v) => { (globalThis as unknown as { answer: number }).answer = v; }, n);
  const has = (id: string) => { const m = store().get(id); return m.tracks.every((t) => t.parts.every((p) => fs.existsSync(path.join(store().folder(id), p.file)))); };

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await menu('Delete audio').selectOption('365'); // nothing is old enough, so there is nothing to ask
  await until('the rule', () => savedSettings().deleteAudioDays === 365);
  await page.getByRole('button', { name: /^Kept/ }).click();
  await page.getByText('audio is deleted on').waitFor();
  await page.getByRole('button', { name: 'Keep it' }).click();
  await until('the protection', () => store().get(ids[0]).keepAudio);
  await page.getByText('audio is kept').waitFor();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await menu('Delete audio').selectOption('30'); // you say no
  await until('the question', () => true);
  await page.waitForTimeout(500);
  expect(savedSettings().deleteAudioDays).toBe(365);
  expect(await menu('Delete audio').inputValue()).toBe('365');
  await page.getByRole('button', { name: /^Old/ }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  await answer(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await menu('Delete audio').selectOption('30');
  await until('the deletion', () => !!store().get(ids[1]).audioRemovedAt);
  expect(ids.map(has)).toEqual([true, false, true]);
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual(Array(2).fill('Delete the audio of 1 meeting now?'));
  expect(audioFiles(store().get(ids[1])).every((f) => f.endsWith('.bin'))).toBe(true);
  await page.getByText(`The audio of 1 meeting was moved to the ${BIN}`).waitFor();

  await page.getByRole('button', { name: /^Old/ }).click();
  await page.getByText('Words of Old').waitFor();
  await page.getByText(`The audio was moved to the ${BIN} on`).waitFor();
  await shot('22-no-audio');
  expect(await page.getByRole('button', { name: 'Play', exact: true }).count()).toBe(0);
  expect(await page.getByRole('button', { name: /Transcribe/ }).count()).toBe(0);
});

test('every page passes an accessibility check, also with large text and high contrast', async () => {
  settings({ deleteAudioDays: 30, rewriting: true });
  const m = addMeeting('Weekly sync', 'meeting-short-en.wav');
  const model = { id: 'x', name: 'X', licence: 'MIT', runtime: 'x' }, segments = [
    { id: 's0001', track: 'me' as const, speaker: 'Me', startMs: 0, endMs: 4000, text: 'The budget is 12 percent.', echoOf: null, flags: ['doubtful' as const] },
    { id: 's0002', track: 'others' as const, speaker: 'Others', startMs: 4000, endMs: 8000, text: 'मैंने कल staging पर नया build deploy कर दिया है।', echoOf: null, flags: [] },
    { id: 's0003', track: 'me' as const, speaker: 'Me', startMs: 4000, endMs: 8000, text: 'नया build deploy', echoOf: 's0002', flags: [] },
  ];
  const live = store().addTranscript(m.id, { kind: 'live', model, settings: {}, segments: segments.slice(0, 1) }), final = store().addTranscript(m.id, { kind: 'final', model, settings: {}, segments });
  store().addRewrite(m.id, { transcript: final.id, style: { id: 'summary', name: 'Summary', structure: 'summary', write: 'en' }, prompt: '', model, settings: {}, blocks: [
    { id: 'b1', kind: 'overview', speaker: null, who: null, due: null, text: 'They spoke about the budget.', sourceSegments: ['s0001'], flags: [], checked: false, generated: null },
    { id: 'b2', kind: 'action', speaker: null, who: 'Others', due: 'Friday', text: 'Deploy the build.', sourceSegments: ['s0002'], flags: [{ kind: 'new-fact', detail: 'Friday' }], checked: false, generated: null },
  ] });
  store().update(m.id, { status: 'ready', activeTranscript: final.id });
  await open(FAKE);
  const found: string[] = [], wide: string[] = [];
  const pages: [string, () => Promise<unknown>][] = [
    ['home', async () => page.getByRole('heading', { name: 'Choose a meeting' }).waitFor()],
    ['transcript', async () => { await page.getByRole('button', { name: /^Weekly sync/ }).click(); await page.getByText('The budget is 12 percent.').waitFor(); }],
    ['echoes', async () => page.getByRole('checkbox', { name: /your microphone picked up/ }).check()],
    ['compare', async () => { await menu('Compare with').selectOption(live.id); await page.getByRole('table').waitFor(); }],
    ['edit', async () => { await menu('Compare with').selectOption(''); await page.getByRole('button', { name: 'Edit', exact: true }).click(); await page.getByLabel('Text at 00:00').waitFor(); }],
    ['rewritten', async () => { await page.getByRole('button', { name: 'Discard' }).click(); await page.getByRole('button', { name: 'Rewritten' }).click(); await page.getByText('Deploy the build.').waitFor(); }],
    ['models', async () => { await page.getByRole('button', { name: 'Models', exact: true }).click(); await page.getByRole('heading', { name: 'Speech to text' }).waitFor(); }],
    ['settings', async () => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('heading', { name: 'Settings' }).waitFor(); }],
    ['search', async () => { await page.getByLabel('Search all meetings').fill('budget'); await page.locator('.hit').first().waitFor(); }],
  ];
  for (const [name, go] of pages) { await go(); if (name === 'settings') await page.getByText(/^Version/).scrollIntoViewIfNeeded(); await check(name, found); wide.push(...(await overflows()).map((o) => `${name}: ${o}`)); if (['home', 'compare', 'edit'].includes(name)) continue; await shot(`30-${name}`); }
  await page.getByLabel('Search all meetings').fill('');

  // The largest text in the smallest window.
  await menu('Text size').selectOption('150');
  await until('the size', () => savedSettings().textSize === 150);
  expect(await page.evaluate(() => innerWidth)).toBeGreaterThanOrEqual(690); // the window grew with the text
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((w) => w.isVisible())!; w.setMinimumSize(1, 1); w.setContentSize(720, 480); }); // like a small screen
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => innerWidth)).toBeLessThanOrEqual(480);
  for (const [name, go] of pages.filter(([n]) => ['settings', 'models', 'transcript', 'rewritten'].includes(n)).reverse()) {
    if (name === 'rewritten') { await page.getByRole('button', { name: /^Weekly sync/ }).click(); await page.getByRole('button', { name: 'Rewritten' }).click(); await page.getByText('Deploy the build.').waitFor(); }
    else if (name === 'transcript') { await page.getByRole('button', { name: 'Transcript', exact: true }).click(); await page.getByText('नया build deploy', { exact: false }).first().waitFor(); } else await go();
    wide.push(...(await overflows()).map((o) => `${name}: ${o}`));
    await shot(`31-large-${name}`);
  }
  await page.emulateMedia({ forcedColors: 'active' });
  await shot('32-high-contrast');
  expect({ found, wide }).toEqual({ found: [], wide: [] });
});
