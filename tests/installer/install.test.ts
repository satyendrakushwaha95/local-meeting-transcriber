/**
 * Installs the app into a temporary folder, uses it, upgrades it and removes it. Needs release/Meeting Transcriber Setup
 * <version>.exe from "npm run installer". It makes a second installer with a higher version for the upgrade.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { wordErrorRate } from '../../src/core/text.js';
import { MeetingStore } from '../../src/core/meetings.js';
import { fixture, root } from '../helpers.js';
import { app, data, kill, open, page, settings, until } from '../app/harness.js';

const NAME = 'Meeting Transcriber', { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
const NEXT = version.replace(/\d+$/, (n) => String(Number(n) + 1));
// A space, an accent and Hindi letters, as in many Windows user names.
const base = path.join(os.tmpdir(), 'transcriber-installer-é हिन्दी'), dir = path.join(base, NAME), exe = path.join(dir, `${NAME}.exe`);
const setup = path.join(root, `release/${NAME} Setup ${version}.exe`), upgrade = path.join(root, `release/upgrade/${NAME} Setup ${NEXT}.exe`);
const uninstaller = path.join(dir, `Uninstall ${NAME}.exe`), menuLink = path.join(process.env['APPDATA']!, `Microsoft/Windows/Start Menu/Programs/${NAME}.lnk`);

const powershell = (command: string) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${command}`], { encoding: 'utf8' }).trim();
const entries = () => powershell(`Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | ? DisplayName -like '${NAME}*' | % DisplayVersion`);
const startsWithWindows = () => powershell(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'${NAME}'`);
// /D must come last and without quotes, even with spaces.
const install = (file: string) => spawnSync(file, ['/S', `/D=${dir}`], { windowsVerbatimArguments: true }).status;
/** Other copies of the app may be running. */
const OWN = `Get-Process -Name '${NAME}' -ErrorAction SilentlyContinue | ? { $_.Path -like '${dir}\\*' }`;
const installedVersion = () => powershell(`(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`);

beforeAll(() => {
  if (entries()) throw new Error(`${NAME} is installed on this computer. This test would replace it, so it does not run.`);
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base);
  if (!fs.existsSync(upgrade)) execFileSync(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), '--win', `-c.extraMetadata.version=${NEXT}`, '-c.directories.output=release/upgrade', '-c.compression=store'], { cwd: root, stdio: 'ignore' });
}, 300_000);
afterAll(() => {
  if (fs.existsSync(uninstaller)) spawnSync(uninstaller, ['/S', `_?=${dir}`], { windowsVerbatimArguments: true });
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test('installs, works without developer tools, upgrades and uninstalls without touching your data', async () => {
  expect(install(setup)).toBe(0);
  expect(installedVersion()).toContain(version);
  expect(entries()).toBe(version);
  expect(fs.existsSync(menuLink)).toBe(true);
  expect(fs.readFileSync(path.join(dir, 'resources/licences.txt'), 'utf8')).toMatch(/sherpa-onnx[\s\S]*react[\s\S]*mediabunny|mediabunny[\s\S]*react/i);

  // Everything the user owns is also under a folder with unusual letters.
  process.env['APP_EXE'] = exe;
  const own = path.join(base, 'सत्येन्द्र data'), meetings = path.join(own, 'Meetings'), models = path.join(own, 'models');
  fs.mkdirSync(own);
  fs.mkdirSync(path.join(models, 'tinyasr-hi'), { recursive: true });
  // fs.cpSync writes to a garbled path when the name has such letters.
  for (const f of fs.readdirSync(path.join(root, 'models/tinyasr-hi'))) fs.copyFileSync(path.join(root, 'models/tinyasr-hi', f), path.join(models, 'tinyasr-hi', f));
  for (const m of ['whisper-large-v3-turbo-int8', 'qwen3-asr-0.6b-int8']) fs.symlinkSync(path.join(root, 'models', m), path.join(models, m), 'junction');
  settings({ meetingsFolder: meetings, modelsFolder: models, profile: 'hindi' });
  await open();
  const about = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, path: process.env['PATH'], root: app.getAppPath() }));
  expect(about).toMatchObject({ packaged: true, root: path.join(dir, 'resources/app.asar') });
  expect(about.path).not.toMatch(/node|npm|git/i);

  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as unknown as typeof dialog.showOpenDialog; }, fixture('meeting-short-mixed.wav'));
  await page.getByRole('button', { name: /Import a recording/ }).click();
  const store = new MeetingStore(meetings), text = (kind: string) => store.transcripts(store.list().meetings[0]!.id).filter((t) => t.kind === kind)[0]!.segments.map((s) => s.text).join(' ');
  const script = fs.readFileSync(fixture('meeting-short-mixed.txt'), 'utf8');
  const m = await until('the transcript and smaller audio', () => { const [m] = store.list().meetings; return m?.status === 'ready' && !m.shrinkAudio && m; }, 120_000);
  expect(store.transcripts(m.id).find((t) => t.kind === 'final')!.model.id).toBe('tinyasr-hi');
  expect(wordErrorRate(script, text('final'), true)).toBeLessThan(0.2);
  // The other two kinds of engine load their libraries and models from these folders too.
  for (const [model, label] of [['whisper-large-v3-turbo-int8', 'Whisper'], ['qwen3-asr-0.6b-int8', 'Qwen3']] as const) {
    await page.getByLabel('Model').selectOption(model);
    await page.getByRole('button', { name: 'Transcribe again' }).click();
    const libraries = await until('the speech library', () => { const all = powershell(`${OWN} | % { $_.Modules.FileName } | Sort-Object -Unique`); return /sherpa-onnx\.node/.test(all) && /onnxruntime\.dll/.test(all) && all; });
    expect(libraries.split(/\r?\n/).filter((f) => /sherpa|onnxruntime/i.test(f) && !f.startsWith(path.join(dir, 'resources/app.asar.unpacked')))).toEqual([]);
    expect(libraries).not.toMatch(/voice-transcription|Program Files\\nodejs/i); // nothing from the project or from Node.js
    await until(label, () => store.get(m.id).status === 'ready' && store.transcripts(m.id).some((t) => t.model.id === model), 120_000);
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel(/Start with Windows/).click();
  await until('the login item', () => startsWithWindows().includes('--hidden'));
  expect(startsWithWindows()).toContain(exe);

  // An upgrade never ends a running app.
  const settingsFile = path.join(data, 'user/settings.json'), before = fs.readFileSync(settingsFile, 'utf8'), files = () => fs.readdirSync(own, { recursive: true }).sort(), had = files();
  expect(install(upgrade)).toBe(3);
  expect(installedVersion()).toContain(version);
  expect(app.process().exitCode).toBeNull();
  await page.getByRole('heading', { name: 'Settings' }).waitFor();
  kill();
  await until('the app to close', () => app.process().exitCode !== null || app.process().signalCode !== null || !powershell(`(${OWN}).Id`));

  expect(install(upgrade)).toBe(0);
  expect(installedVersion()).toContain(NEXT);
  expect(entries()).toBe(NEXT);
  expect(startsWithWindows()).toContain('--hidden');
  expect(fs.readFileSync(settingsFile, 'utf8')).toBe(before);
  expect(files()).toEqual(had);
  await open();
  await page.getByRole('button', { name: /^meeting-short-mixed/ }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  kill();
  await new Promise((r) => setTimeout(r, 1500));

  expect(spawnSync(uninstaller, ['/S', `_?=${dir}`], { windowsVerbatimArguments: true }).status).toBe(0);
  expect(fs.existsSync(exe)).toBe(false);
  expect([entries(), startsWithWindows(), fs.existsSync(menuLink)]).toEqual(['', '', false]);
  expect(files()).toEqual(had);
  expect(fs.readFileSync(settingsFile, 'utf8')).toBe(before);
});
