import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { licenceProblem, type ModelEntry } from './catalogue.js';
import { renameSafely, writeJsonSafely } from './files.js';

export type ModelState = 'missing' | 'ready' | 'damaged';
export interface InstallProgress { stage: 'waiting' | 'downloading' | 'unpacking'; doneBytes: number; totalBytes: number }
export interface InstallOptions {
  approved: readonly string[]; onProgress?(p: InstallProgress): void; signal?: AbortSignal; fetch?: typeof fetch;
}

const MARKER = 'installed.json';
const markerSchema = z.object({ id: z.string(), files: z.array(z.object({ path: z.string(), bytes: z.number() })) });

export const downloadBytes = (model: ModelEntry) => model.downloads.reduce((sum, d) => sum + d.bytes, 0);

/** Whether a model is complete on disk. Sizes are compared, which is quick and catches cut-off or missing files. */
export function modelState(model: ModelEntry, modelsDir: string): ModelState {
  const dir = path.join(modelsDir, model.id);
  if (!fs.existsSync(dir)) return 'missing';
  try {
    const { files } = markerSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')));
    const whole = files.every((f) => fs.statSync(path.join(dir, f.path)).size === f.bytes);
    return whole && Object.values(model.files).every((f) => fs.existsSync(path.join(dir, f))) ? 'ready' : 'damaged';
  } catch { return 'damaged'; }
}

/** Records what a complete model folder contains. */
export function markInstalled(model: ModelEntry, dir: string): void {
  for (const f of Object.values(model.files)) if (!fs.existsSync(path.join(dir, f))) throw new Error(`${model.name}: the download does not contain ${f}`);
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== MARKER).map((f) => {
    const full = path.join(f.parentPath, f.name);
    return { path: path.relative(dir, full).replaceAll('\\', '/'), bytes: fs.statSync(full).size };
  });
  writeJsonSafely(path.join(dir, MARKER), { id: model.id, licence: model.licence, downloads: model.downloads, files });
}

/** Downloads, verifies and unpacks a model. An interrupted download continues where it stopped. */
export async function installModel(model: ModelEntry, modelsDir: string, options: InstallOptions): Promise<void> {
  const refused = licenceProblem(model, options.approved);
  if (refused) throw new Error(refused);

  const incoming = path.join(modelsDir, '.incoming'), unpacked = path.join(incoming, model.id);
  fs.mkdirSync(incoming, { recursive: true });
  const totalBytes = downloadBytes(model);
  const free = fs.statfsSync(incoming);
  if (free.bavail * free.bsize < totalBytes * 3) throw new Error(`Not enough free disk space for ${model.name}: about ${(totalBytes * 3 / 1e9).toFixed(1)} GB is needed while installing`);

  let before = 0;
  const parts: string[] = [];
  for (const d of model.downloads) {
    const part = path.join(incoming, `${d.sha256}.part`);
    await fetchPart(d, part, options, (done) => options.onProgress?.({ stage: 'downloading', doneBytes: before + done, totalBytes }));
    if (await sha256(part) !== d.sha256) {
      fs.rmSync(part);
      throw new Error(`${model.name}: a downloaded file did not match its checksum and was discarded`);
    }
    before += d.bytes;
    parts.push(part);
  }

  options.onProgress?.({ stage: 'unpacking', doneBytes: totalBytes, totalBytes });
  fs.rmSync(unpacked, { recursive: true, force: true });
  fs.mkdirSync(unpacked);
  for (const [i, d] of model.downloads.entries()) {
    if (d.unpack) await untar(parts[i]!, unpacked, options.signal);
    else fs.copyFileSync(parts[i]!, path.join(unpacked, d.saveAs!));
  }
  markInstalled(model, unpacked);
  const target = path.join(modelsDir, model.id);
  fs.rmSync(target, { recursive: true, force: true });
  renameSafely(unpacked, target);
  for (const part of parts) fs.rmSync(part, { force: true });
}

async function fetchPart(d: ModelEntry['downloads'][number], part: string, options: InstallOptions, onBytes: (n: number) => void): Promise<void> {
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (have > d.bytes) { fs.rmSync(part); have = 0; }
  if (have === d.bytes) { onBytes(have); return; }

  const response = await (options.fetch ?? fetch)(d.url, { headers: have ? { range: `bytes=${have}-` } : {}, signal: options.signal ?? null });
  if (!response.ok || !response.body) throw new Error(`Download failed: the server answered ${response.status}`);
  if (response.status !== 206) have = 0; // the server ignored the range and is sending everything
  const fd = fs.openSync(part, have ? 'a' : 'w');
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      have += chunk.length;
      if (have > d.bytes) throw new Error('Download failed: the file is larger than expected');
      fs.writeSync(fd, chunk);
      onBytes(have);
    }
  } finally { fs.closeSync(fd); }
  if (have !== d.bytes) throw new Error('The download was cut off. Start it again to continue from where it stopped');
}

async function sha256(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Uses the tar program that comes with Windows and macOS. It refuses paths that lead outside the target folder. */
function untar(archive: string, dir: string, signal?: AbortSignal): Promise<void> {
  const tar = process.platform === 'win32' ? path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';
  return new Promise((resolve, reject) => {
    const child = spawn(tar, ['-xjf', archive, '-C', dir, '--strip-components', '1'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, ...(signal ? { signal } : {}) });
    let error = '';
    child.stderr.on('data', (d) => { error = `${error}${d}`.slice(-500); });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Unpacking failed: ${error || `code ${code}`}`))));
  });
}
