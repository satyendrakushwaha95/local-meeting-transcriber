// Collects the licence texts of everything in the installed app into dist/licences.txt.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8').trim();
const bundled = read('dist/web/.vite/license.md');
const speech = process.platform === 'darwin' ? 'sherpa-onnx-darwin-arm64' : 'sherpa-onnx-win-x64';
const packages = ['sherpa-onnx-node', speech, 'zod'].map((name) => {
  const dir = path.join(root, 'node_modules', name), { version, license } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  return `## ${name}, ${version} (${license})\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : 'The full text is under "Apache License 2.0" below.'}`;
});
const apache = read('LICENSE');
if (!/Apache License\s+Version 2\.0/.test(apache)) throw new Error('The Apache licence text was not found');
const engine = read('build/speech-engine-licences.txt'), { version } = JSON.parse(read('node_modules/sherpa-onnx-node/package.json'));
if (!engine.includes(`sherpa-onnx ${version},`)) throw new Error(`build/speech-engine-licences.txt does not describe sherpa-onnx ${version}`);

fs.writeFileSync(path.join(root, 'dist/licences.txt'), [
  `${read('NOTICE')}\n\nLicensed under the Apache License 2.0. The full text is at the end.`,
  'Meeting Transcriber uses these open-source projects, which keep their own licences.',
  'Electron and Chromium: see LICENSE.electron.txt and LICENSES.chromium.html in the folder of the app.\nSpeech models: each model\'s folder contains its licence. Rewriting models: shown by Ollama and on the Models page.',
  ...packages,
  `## ONNX Runtime, included in ${speech} (MIT)\n\n${read('build/onnxruntime-licence.txt')}`,
  engine,
  bundled.replace(/\r/g, ''),
  `## Apache License 2.0\n\n${apache}`,
].join('\n\n\n').replace(/\r?\n/g, '\r\n') + '\r\n');
