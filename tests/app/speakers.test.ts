import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { fixture } from '../helpers.js';
import { addMeeting, app, data, menu, open, page, settings, shot, store, until } from './harness.js';

interface Said { who: string; startMs: number; endMs: number }
const script = (name: string) => JSON.parse(fs.readFileSync(fixture(`${name}.json`), 'utf8')) as Said[];
const active = (id: string) => store().transcript(id, store().get(id).activeTranscript!)!;
/** For each turn of the script, the speaker the app gave to the line in its middle. */
const heard = (id: string, turns: Said[]) => turns.map((t) => active(id).segments.find((s) => !s.echoOf && s.track === 'others' && s.startMs <= (t.startMs + t.endMs) / 2 && s.endMs >= (t.startMs + t.endMs) / 2)?.speaker);
const names = (turns: Said[], map: Record<string, string>) => turns.map((t) => map[t.who]);
const answer = (response: number) => app.evaluate(({ dialog }, r) => { dialog.showMessageBox = (async () => ({ response: r, checkboxChecked: false })) as typeof dialog.showMessageBox; }, response);

test('tells people apart, renames and joins them, and recognises a remembered voice in the next meeting', { timeout: 240_000 }, async () => {
  settings({ profile: 'low-power', audioFormat: 'opus' });
  const first = addMeeting('Group call', 'group-call.wav'), second = addMeeting('Next call', 'group-call-2.wav');
  const turns = script('group-call'), turns2 = script('group-call-2');
  await open();
  await page.getByRole('button', { name: /^Group call/ }).click();
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await until('the transcript', () => store().transcripts(first.id).length === 1 && !store().get(first.id).shrinkAudio);
  expect(heard(first.id, turns)).toEqual(names(turns, { David: 'Speaker 1', Heera: 'Speaker 2', Ravi: 'Speaker 3' }));

  await page.getByRole('button', { name: 'Speakers', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Speakers' }), rename = async (from: string, to: string) => { await panel.getByLabel(`Name of ${from}`).fill(to); await panel.getByLabel(`Name of ${from}`).press('Enter'); await until(to, () => active(first.id).segments.some((s) => s.speaker === to)); await panel.getByLabel(`Name of ${to}`).waitFor(); };
  await rename('Speaker 2', 'Heera');
  await shot('40-speakers');
  expect(store().transcripts(first.id)).toHaveLength(1);
  await page.getByLabel('Search all meetings').fill('three weeks');
  await page.locator('.hit', { hasText: 'Speaker 1' }).waitFor();
  await page.getByLabel('Search all meetings').fill('');

  // One line can be given to someone else, as a new version.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.transcript li').first().getByRole('combobox').selectOption('Heera');
  await shot('41-edit-speaker');
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await until('the new version', () => active(first.id).kind === 'edited');
  expect(active(first.id).segments.find((s) => !s.echoOf)!.speaker).toBe('Heera');

  // With a number of people, from the smaller audio files.
  await menu('People on the other side').selectOption('2');
  await page.getByRole('button', { name: 'Tell speakers apart again' }).click();
  await until('two speakers', () => active(first.id).settings['speakers'] === 2);
  expect(new Set(active(first.id).segments.filter((s) => s.track === 'others').map((s) => s.speaker)).size).toBe(2);
  await menu('People on the other side').selectOption('0');
  await page.getByRole('button', { name: 'Tell speakers apart again' }).click();
  await until('three speakers', () => active(first.id).settings['speakers'] === 3);
  expect(heard(first.id, turns)).toEqual(names(turns, { David: 'Speaker 1', Heera: 'Speaker 2', Ravi: 'Speaker 3' }));

  // Nothing about voices is saved until it is turned on and asked for.
  const file = path.join(data, 'user/voices.json');
  expect(await panel.getByRole('button', { name: /Remember/ }).count()).toBe(0);
  await answer(1);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel(/^Remember voices/).click();
  expect(await page.getByLabel(/^Remember voices/).isChecked()).toBe(false);
  await answer(0);
  await page.getByLabel(/^Remember voices/).click();
  await page.getByText('No voices yet').waitFor();
  await page.getByRole('button', { name: /^Group call/ }).click();
  await page.getByRole('button', { name: 'Speakers', exact: true }).click();
  await rename('Speaker 3', 'Ravi');
  expect(fs.existsSync(file)).toBe(false);
  await page.getByRole('button', { name: 'Remember the voice of Ravi' }).click();
  await until('the voice', () => fs.existsSync(file));
  expect(fs.readFileSync(file, 'utf8')).not.toContain('0.0');

  await page.getByRole('button', { name: /^Next call/ }).click();
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await until('the second transcript', () => store().transcripts(second.id).length === 1);
  expect(heard(second.id, turns2)).toEqual(names(turns2, { Ravi: 'Ravi', Mark: 'Speaker 1', Heera: 'Speaker 2' }));
  await page.getByRole('button', { name: 'Speakers', exact: true }).click();
  await page.getByText('recognised by voice').waitFor();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('list', { name: 'Remembered voices' }).scrollIntoViewIfNeeded();
  await shot('42-voices');
  await page.getByLabel(/^Remember voices/).click();
  await until('the voices to be gone', () => !fs.existsSync(file));
});

test('one person on the other side stays "Others", and it can be turned off', { timeout: 120_000 }, async () => {
  settings({ profile: 'low-power', separateSpeakers: false });
  const m = addMeeting('Off', 'group-call.wav');
  await open();
  await page.getByRole('button', { name: /^Off/ }).click();
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await until('the transcript', () => store().transcripts(m.id).length === 1);
  expect([...new Set(active(m.id).segments.map((s) => s.speaker))]).toEqual(['Others']);
});
