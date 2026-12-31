import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { ModelEntry } from '../../src/core/catalogue.js';
import { installModel, modelState } from '../../src/core/download.js';
import { temporaryFolder } from '../helpers.js';

const approved = ['MIT'];
const weights = crypto.randomBytes(200_000);

/** A model with one archive and one plain file, and a server that can cut the connection. */
function setup(cutAt = Infinity) {
  const dir = temporaryFolder(), source = path.join(dir, 'source'), models = path.join(dir, 'models');
  fs.mkdirSync(path.join(source, 'pack'), { recursive: true });
  fs.writeFileSync(path.join(source, 'pack/weights.onnx'), weights);
  const tar = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar';
  execFileSync(tar, ['-cjf', path.join(dir, 'pack.tar.bz2'), '-C', source, 'pack']);
  const files: Record<string, Buffer> = { 'https://x.test/pack': fs.readFileSync(path.join(dir, 'pack.tar.bz2')), 'https://x.test/LICENSE': Buffer.from('MIT') };
  const entry = (url: string, extra: object) => ({ url, bytes: files[url]!.length, sha256: crypto.createHash('sha256').update(files[url]!).digest('hex'), ...extra });
  const licence = { spdx: 'MIT', url: 'https://x.test' };
  const model: ModelEntry = {
    id: 'demo', name: 'Demo', engine: 'sherpa-offline', architecture: 'whisper', roles: ['final'], languages: ['en'], licence, includes: [], runtime: 'x',
    downloads: [entry('https://x.test/pack', { unpack: 'tar.bz2' }), entry('https://x.test/LICENSE', { saveAs: 'LICENSE' })], files: { encoder: 'weights.onnx' },
  };
  const requests: (string | null)[] = [];
  const server = { cutAt, fetch: (async (url: string, init: RequestInit) => {
    const range = new Headers(init.headers).get('range'), from = Number(range?.match(/\d+/)?.[0] ?? 0);
    requests.push(range);
    return new Response(files[url]!.subarray(from, server.cutAt), { status: range ? 206 : 200 });
  }) as typeof fetch };
  return { model, models, requests, server, files };
}

test('installs, verifies and unpacks a model, then notices damage', async () => {
  const { model, models, server } = setup();
  expect(modelState(model, models)).toBe('missing');
  await installModel(model, models, { approved, fetch: server.fetch });
  expect(modelState(model, models)).toBe('ready');
  expect(fs.readFileSync(path.join(models, 'demo/weights.onnx')).equals(weights)).toBe(true);
  expect(fs.readdirSync(path.join(models, '.incoming'))).toEqual([]);
  fs.truncateSync(path.join(models, 'demo/weights.onnx'), 10);
  expect(modelState(model, models)).toBe('damaged');
  await installModel(model, models, { approved, fetch: server.fetch });
  expect(modelState(model, models)).toBe('ready');
});

test('continues a download that was cut off', async () => {
  const { model, models, requests, server } = setup(70_000);
  await expect(installModel(model, models, { approved, fetch: server.fetch })).rejects.toThrow(/cut off/);
  expect(modelState(model, models)).toBe('missing');
  server.cutAt = Infinity;
  await installModel(model, models, { approved, fetch: server.fetch });
  expect(requests).toEqual([null, 'bytes=70000-', null]);
  expect(modelState(model, models)).toBe('ready');
});

test('discards a download that does not match its checksum', async () => {
  const { model, models, server, files } = setup();
  files['https://x.test/pack']![100]! ^= 1;
  await expect(installModel(model, models, { approved, fetch: server.fetch })).rejects.toThrow(/checksum/);
  expect(modelState(model, models)).toBe('missing');
  expect(fs.readdirSync(path.join(models, '.incoming'))).toEqual([]);
});

test('reports a server error', async () => {
  const { model, models } = setup();
  await expect(installModel(model, models, { approved, fetch: async () => new Response('', { status: 404 }) })).rejects.toThrow(/404/);
});
