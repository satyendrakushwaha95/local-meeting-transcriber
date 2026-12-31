import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { loadCatalogue, type ModelEntry } from '../../src/core/catalogue.js';
import { Models } from '../../src/main/models.js';
import { root, temporaryFolder } from '../helpers.js';

test('models that share a file are downloaded one after the other', async () => {
  const dir = temporaryFolder(), shared = Buffer.from('the same voice detector'), sha256 = crypto.createHash('sha256').update(shared).digest('hex');
  const { models: [example] } = loadCatalogue(path.join(root, 'config/models.json'), path.join(dir, 'none.json'), ['MIT', 'Apache-2.0', 'BSD-3-Clause']);
  const entry = (id: string): ModelEntry => ({ ...example!, id, files: { model: 'vad.onnx' }, downloads: [{ ...example!.downloads[0]!, url: 'https://example.com/vad.onnx', bytes: shared.length, sha256, unpack: false, saveAs: 'vad.onnx' }] } as ModelEntry);
  let running = 0, most = 0;
  vi.stubGlobal('fetch', async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 30));
    running--;
    return new Response(shared);
  });
  try {
    const all = [entry('one'), entry('two'), entry('three')], states: string[] = [];
    const models = new Models(() => ({ catalogue: { models: all, rewriters: [], problems: [] }, dir, approved: ['MIT', 'Apache-2.0', 'BSD-3-Clause'] }), () => states.push(models.list().map((m) => m.progress?.stage ?? m.state).join()));
    const jobs = all.map((m) => models.install(m.id));
    models.cancel('two');
    await Promise.all(jobs);
    expect(most).toBe(1);
    expect(states).toContain('downloading,waiting,waiting');
    expect(models.list().map((m) => m.state)).toEqual(['ready', 'missing', 'ready']);
    expect(models.busy).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'three/vad.onnx'), 'utf8')).toBe('the same voice detector');
  } finally { vi.unstubAllGlobals(); }
});
