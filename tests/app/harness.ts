/** Drives the real app in a temporary folder: real window, real files, real models. */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterEach, beforeEach } from 'vitest';
import { MeetingStore, type Meeting } from '../../src/core/meetings.js';
import { WavReader } from '../../src/core/wav.js';
import { fixture, root } from '../helpers.js';

const SHOTS = process.env['SHOTS'], mac = process.platform === 'darwin';
export const BIN = mac ? 'Trash' : 'Recycle Bin';
/** Set to the program of the packed or installed app to test that instead of the source. */
const installed = () => process.env['APP_EXE'];
/** What an account without developer tools has. */
const PLAIN = () => (mac ? { ...Object.fromEntries(['HOME', 'USER', 'TMPDIR'].map((k) => [k, process.env[k] ?? ''])), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } : { ...Object.fromEntries(['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'COMPUTERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OneDrive'].map((k) => [k, process.env[k] ?? ''])), PATH: `${process.env['SystemRoot']}\\System32;${process.env['SystemRoot']}` });
export let data: string, app: ElectronApplication, page: Page;
let player: ChildProcess | undefined, before: ChildProcess | undefined;

export async function open(...extra: string[]): Promise<void> {
  // A second copy refuses to start while a killed one is still going away.
  if (before && before.exitCode === null && before.signalCode === null) await new Promise((r) => before.once('exit', r));
  const exe = installed();
  app = await _electron.launch({ ...(exe ? { env: PLAIN() } : {}), executablePath: exe ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron'), args: [...(exe ? [] : [root]), `--user-data-dir=${path.join(data, 'user')}`, ...extra], cwd: exe ? path.dirname(exe) : root });
  before = app.process();
  app.process().stderr?.on('data', (d) => { if (/\[\w+\.js:\d+\]|Error/.test(String(d))) console.error(String(d)); });
  // The first window can be the hidden one that converts audio, which closes when it is done.
  for (let found: Page | undefined; ; await new Promise((r) => setTimeout(r, 50))) if ((found = app.windows().find((w) => w.url().endsWith('/ui/index.html')))) { page = found; break; }
  await page.getByRole('heading').or(page.getByRole('button', { name: 'Settings' })).first().waitFor();
}
export const store = () => new MeetingStore(path.join(data, 'meetings'));
export const kill = () => { if (mac) process.kill(app.process().pid!, 'SIGKILL'); else execFileSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { stdio: 'ignore' }); };
/** With SHOTS set to a folder, keeps a picture of the window in light and dark. */
export const shot = async (name: string) => {
  if (SHOTS) for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
};
export const settings = (change: object) => {
  fs.mkdirSync(path.join(data, 'user'), { recursive: true });
  fs.writeFileSync(path.join(data, 'user/settings.json'), JSON.stringify({ meetingsFolder: path.join(data, 'meetings'), modelsFolder: path.join(root, 'models'), consentReminder: false, shortcut: '', setupDone: true, ...change }));
};

export async function until<T>(what: string, check: () => T | undefined | false, ms = 60_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try { const value = check(); if (value) return value; } catch { /* a file is being replaced */ }
  }
  throw new Error(`Timed out waiting for ${what}. Window says: ${await page.locator('main').innerText().catch(() => 'nothing')}`);
}
/**
 * Clicks a button and returns the time until this many elements are drawn. Measured inside the window, because finding
 * thousands of fields from outside takes several seconds by itself.
 */
export const drawn = (button: string, wanted: string, count: number): Promise<number> => page.evaluate(async ({ button, wanted, count }) => {
  const at = performance.now(), frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  [...document.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(button))!.click();
  while (document.querySelectorAll(wanted).length < count) await frame();
  await frame();
  return Math.round(performance.now() - at);
}, { button, wanted, count });
export const menu = (label: string) => page.locator('label', { hasText: new RegExp(`^${label}`) }).locator('select');
export const only = (): Meeting => store().list().meetings[0]!;
export const seconds = (m: Meeting, track: number, part = 0) => { const r = new WavReader(path.join(store().folder(m.id), m.tracks[track]!.parts[part]!.file)); r.close(); return r.samples / 16000; };

/** Plays a clip through the speakers from another program, like a meeting app would. */
export function play(file: string): void {
  if (mac) { player = spawn('afplay', [file], { stdio: 'ignore' }); return; }
  player = spawn('powershell', ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${file}').PlaySync()`], { stdio: 'ignore' });
}
/** A finished recording on disk, without having to record it. */
export function addMeeting(title: string, wav: string): Meeting {
  const s = store(), m = s.create({ title, language: 'en', profile: 'english', tracks: [{ id: 'me' }, { id: 'others' }] }), folder = s.folder(m.id);
  const source = new WavReader(fixture(wav)), pcm = Int16Array.from(source.read(0, source.samples), (v) => v * 32768);
  const header = fs.readFileSync(fixture(wav)).subarray(0, 44);
  source.close();
  for (const [track, audio] of [['others', pcm], ['me', new Int16Array(pcm.length)]] as const) {
    const h = Buffer.from(header); h.writeUInt32LE(16, 16); h.write('data', 36); h.writeUInt32LE(audio.byteLength, 40);
    fs.writeFileSync(path.join(folder, `audio/${track}.001.wav`), Buffer.concat([h, Buffer.from(audio.buffer)]));
  }
  return s.update(m.id, { status: 'recorded', durationMs: Math.round(pcm.length / 16), tracks: m.tracks.map((t) => ({ ...t, parts: [{ file: `audio/${t.id}.001.wav`, offsetMs: 0 }] })) });
}

beforeEach(() => { data = fs.mkdtempSync(path.join(process.env['TEMP'] ?? '/tmp', 'transcriber-app-')); });
afterEach(async () => {
  player?.kill();
  try { kill(); } catch { /* already closed */ }
  // Windows keeps files open for a moment after a process is killed, and rmSync does not retry every such error.
  for (let attempt = 1; ; attempt++) {
    await new Promise((r) => setTimeout(r, 500));
    try { fs.rmSync(data, { recursive: true, force: true }); break; } catch (e) { if (attempt === 20) throw e; }
  }
});


export const savedSettings = () => JSON.parse(fs.readFileSync(path.join(data, 'user/settings.json'), 'utf8'));
export const processId = (name: string) => app.evaluate(({ app }, n) => app.getAppMetrics().filter((m) => m.serviceName === n || m.name === n).map((m) => m.pid), name);
export const crash = (pid: number) => { if (mac) process.kill(pid, 'SIGKILL'); else execFileSync('taskkill', ['/PID', String(pid), '/F'], { stdio: 'ignore' }); };
export const audioFiles = (m: Meeting) => fs.readdirSync(path.join(store().folder(m.id), 'audio')).sort();
