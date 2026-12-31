import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { licenceProblem, loadCatalogue, type ModelEntry } from '../../src/core/catalogue.js';
import { installModel } from '../../src/core/download.js';
import { root, temporaryFolder } from '../helpers.js';

const builtIn = path.join(root, 'config/models.json');
const { approved } = JSON.parse(fs.readFileSync(path.join(root, 'config/licences.json'), 'utf8')) as { approved: string[] };
const model = (change: object = {}): ModelEntry => ({ ...structuredClone(loadCatalogue(builtIn, '', approved).models[0]!), ...change });

test('every built-in model and component has an approved open-source licence', () => {
  const raw = JSON.parse(fs.readFileSync(builtIn, 'utf8')) as { models: unknown[]; rewriters: unknown[] };
  const { models, rewriters, problems } = loadCatalogue(builtIn, '', approved);
  expect(problems).toEqual([]);
  expect(models).toHaveLength(raw.models.length);
  expect(rewriters).toHaveLength(raw.rewriters.length);
  expect(rewriters.every((r) => r.digest)).toBe(true);
});

test.each(['CC-BY-4.0', 'OpenMDW-1.1', 'LFM-1.0', 'CC-BY-NC-4.0', 'mit'])('refuses the licence %s, also when the user adds the model', async (spdx) => {
  const dir = temporaryFolder(), user = path.join(dir, 'models.user.json');
  const refused = model({ id: 'mine', name: 'Mine', licence: { spdx, url: 'https://example.org' } });
  fs.writeFileSync(user, JSON.stringify({ schemaVersion: 1, models: [refused] }));
  const { models, problems } = loadCatalogue(builtIn, user, approved);
  expect(models.some((m) => m.id === 'mine')).toBe(false);
  expect(problems.join()).toContain(spdx);
  await expect(installModel(refused, dir, { approved, fetch: () => { throw new Error('must not download'); } })).rejects.toThrow(/not on the approved/);
});

test('a refused licence on a bundled component also refuses the model', () => {
  expect(licenceProblem(model({ includes: [{ name: 'Extra', licence: { spdx: 'CC-BY-4.0', url: 'https://example.org' } }] }), approved)).toContain('Extra');
});

test('a user model with an approved licence is offered, and a licence you accept yourself is respected', () => {
  const user = path.join(temporaryFolder(), 'models.user.json');
  fs.writeFileSync(user, JSON.stringify({ schemaVersion: 1, models: [model({ id: 'a' }), model({ id: 'b', licence: { spdx: 'CC-BY-4.0', url: 'https://example.org' } })] }));
  expect(loadCatalogue(builtIn, user, approved).models.map((m) => m.id)).toContain('a');
  expect(loadCatalogue(builtIn, user, [...approved, 'CC-BY-4.0']).models.map((m) => m.id)).toContain('b');
});

test.each([
  ['a path that leaves the folder', { files: { model: '../../evil.dll' } }],
  ['an unencrypted address', { downloads: [{ url: 'http://example.org/x', bytes: 1, sha256: 'a'.repeat(64), saveAs: 'x' }] }],
  ['a missing checksum', { downloads: [{ url: 'https://example.org/x', bytes: 1, saveAs: 'x' }] }],
])('rejects %s and keeps the other models', (_name, change) => {
  const user = path.join(temporaryFolder(), 'models.user.json');
  fs.writeFileSync(user, JSON.stringify({ schemaVersion: 1, models: [{ ...model({ id: 'bad' }), ...change }] }));
  const { models, problems } = loadCatalogue(builtIn, user, approved);
  expect(models).toHaveLength(5);
  expect(problems).toHaveLength(1);
});

test('rewriting models follow the same rule, and online models are refused by name', () => {
  const user = path.join(temporaryFolder(), 'models.user.json'), licence = { spdx: 'MIT', url: 'https://example.org' };
  const mine = (id: string, ollama: string, change = {}) => ({ id, name: id, ollama, bytes: 1, licence, ...change });
  fs.writeFileSync(user, JSON.stringify({ schemaVersion: 1, rewriters: [mine('ok', 'someone/model:7b'), mine('c1', 'kimi-k3:cloud'), mine('c2', 'gpt-oss:120b-cloud'), mine('vague', 'qwen3.5'), mine('lfm', 'lfm:1b', { licence: { spdx: 'LFM-1.0', url: 'https://example.org' } }), mine('tinyasr-en', 'x:1')] }));
  const { rewriters, problems } = loadCatalogue(builtIn, user, approved), added = rewriters.map((r) => r.id).filter((id) => !/qwen|gemma/.test(id));
  expect(added).toEqual(['ok']);
  expect(problems).toHaveLength(5);
  expect(problems.join()).toMatch(/c1.*server.*c2.*server/s);
});
