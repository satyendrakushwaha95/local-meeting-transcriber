/**
 * Compares speech models on your own recordings.
 *   npm run evaluate -- <meeting folder or audio file> <corrected text file> [--minutes 10] [--models id,id] [--terms names.txt] [--language hi] [--show]
 * The text file is what was really said. An exported transcript that you corrected works as it is.
 */
import { app } from 'electron';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadCatalogue, type ModelEntry } from '../core/catalogue.js';
import { modelState } from '../core/download.js';
import type { JobStats, SpeechMessage, TranscribeJob } from '../core/job.js';
import { meetingSchema } from '../core/meetings.js';
import { mergeTracks, type RawSegment } from '../core/merge.js';
import { settingsSchema } from '../core/settings.js';
import { wordErrorRate, words } from '../core/text.js';
import { convertAudio } from '../main/convert.js';

const root = path.join(__dirname, '../..');
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  minutes: { type: 'string' }, models: { type: 'string' }, terms: { type: 'string' }, language: { type: 'string' }, threshold: { type: 'string' },
  'models-folder': { type: 'string', default: path.join(root, 'models') }, show: { type: 'boolean', default: false },
} });
const [source, referenceFile] = positionals;
if (!source || !referenceFile) {
  console.error('Usage: npm run evaluate -- <meeting folder or audio file> <corrected text file> [--minutes 10] [--models id,id] [--terms names.txt] [--show]');
  process.exit(2);
}

/** Drops the heading, times and names of an exported transcript, leaving the spoken words. */
function spokenText(file: string): string {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => !/^(#|- (Date|Length|Transcribed by): |(Date|Length|Transcribed by): )/.test(l));
  return lines.map((l) => l.replace(/^(\[[\d:]+\]\s*)?(\*\*)?([^:*]{1,40}):(\*\*)?\s*/, (all, time, bold, name) => (time || bold || /^(Me|Others|Speaker)$/.test(name) ? '' : all)).replace(/^\[[\d:]+\]\s*/, '').replace(/\\(.)/g, '$1')).join('\n');
}

const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluate-'));

/** The speech engines read WAV. Anything else is unpacked first. */
async function wav(file: string): Promise<string> {
  if (file.endsWith('.wav')) return file;
  const out = path.join(unpacked, `${path.basename(file)}.wav`);
  await convertAudio(file, out, 'wav');
  return out;
}

async function readSource(): Promise<Pick<TranscribeJob, 'parts' | 'language'>> {
  if (fs.statSync(source!).isFile()) return { parts: [{ offsetMs: 0, files: { others: await wav(path.resolve(source!)) } }], language: values.language ?? 'en' };
  const { tracks, language } = meetingSchema.parse(JSON.parse(fs.readFileSync(path.join(source!, 'meeting.json'), 'utf8')));
  const parts: TranscribeJob['parts'] = [];
  for (const [i, { offsetMs }] of tracks[0]!.parts.entries()) {
    const files: TranscribeJob['parts'][number]['files'] = {};
    for (const t of tracks) files[t.id] = await wav(path.resolve(source!, t.parts[i]!.file));
    parts.push({ offsetMs, files });
  }
  return { parts, language: values.language ?? language };
}

function run(job: TranscribeJob): Promise<{ segments: RawSegment[]; stats: JobStats }> {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(__dirname, '../workers/speech/main.js'), { serialization: 'advanced' });
    const segments: RawSegment[] = [];
    child.on('message', (raw) => {
      const m = raw as SpeechMessage;
      if (m.type === 'piece') segments.push(...m.piece.segments);
      if (m.type === 'error') reject(new Error(m.message));
      if (m.type === 'finished') resolve({ segments, stats: m.stats });
      if (m.type === 'error' || m.type === 'finished') child.disconnect();
    });
    child.on('exit', (code) => reject(new Error(`The speech process stopped with code ${code}`)));
    child.send(job);
  });
}

async function main(): Promise<void> {
  const settings = settingsSchema.parse({}), modelsDir = values['models-folder'];
  const { approved } = JSON.parse(fs.readFileSync(path.join(root, 'config/licences.json'), 'utf8')) as { approved: string[] };
  const catalogue = loadCatalogue(path.join(root, 'config/models.json'), path.join(modelsDir, 'models.user.json'), approved);
  for (const p of catalogue.problems) console.error(p);
  const input = await readSource(), reference = spokenText(referenceFile!), limitMs = values.minutes ? Number(values.minutes) * 60000 : Infinity;
  const terms = values.terms ? fs.readFileSync(values.terms, 'utf8').split(/\r?\n/).map((t) => t.trim()).filter(Boolean) : [];
  const wanted = values.models?.split(',');
  const models = catalogue.models.filter((m: ModelEntry) => m.roles.includes('final') && m.languages.includes(input.language)
    && (!wanted || wanted.includes(m.id)) && modelState(m, modelsDir) === 'ready');
  if (!models.length) throw new Error(`No installed model can transcribe the language "${input.language}"`);

  const rows = [];
  for (const model of models) {
    const { segments, stats } = await run({ speakers: null,
      ...input, model, modelDir: path.join(modelsDir, model.id), threads: settings.threads, pauseSeconds: settings.pauseSeconds, maxPieceSeconds: settings.maxPieceSeconds, speechThreshold: Number(values.threshold ?? settings.speechThreshold), done: [],
    });
    const text = mergeTracks(segments, settings.echoRemoval).filter((s) => !s.echoOf && s.startMs < limitMs).map((s) => s.text).join('\n');
    const said = ` ${words(text).join(' ')} `, missed = terms.filter((t) => !said.includes(` ${words(t).join(' ')} `));
    if (values.show) console.log(`\n--- ${model.name}\n${text}\n`);
    rows.push({
      Model: model.name, 'Word errors': `${(100 * wordErrorRate(reference, text)).toFixed(1)}%`,
      ...(/[\u0900-\u097f]/.test(reference) ? { 'In any script': `${(100 * wordErrorRate(reference, text, true)).toFixed(1)}%` } : {}),
      ...(terms.length ? { 'Missed terms': missed.join(', ') || 'none' } : {}),
      'Minutes per hour': +((stats.detectSeconds + stats.transcribeSeconds) / stats.audioSeconds * 60).toFixed(1), 'Memory (MB)': Math.round(stats.peakMemoryMb),
      'Speech found': `${(100 * stats.speechSeconds / stats.audioSeconds).toFixed(0)}%`,
    });
  }
  console.table(rows);
}

// Runs in Electron, because the app's converter for smaller audio files needs it.
app.on('window-all-closed', () => undefined); // the converter's window is not the last thing to do
void app.whenReady().then(main).then(() => 0, (e: unknown) => { console.error(e instanceof Error ? e.message : e); return 1; }).then((code) => { fs.rmSync(unpacked, { recursive: true, force: true }); app.exit(code); });
