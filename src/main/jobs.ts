import { app, utilityProcess, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { JobState } from '../core/api.js';
import type { ModelEntry, Rewriter } from '../core/catalogue.js';
import { corrector } from '../core/corrections.js';
import { modelState } from '../core/download.js';
import { message } from '../core/files.js';
import type { Piece, SpeakerModel, SpeechMessage, TranscribeJob, VoiceTask } from '../core/job.js';
import type { Meeting, MeetingStore } from '../core/meetings.js';
import { mergeTracks } from '../core/merge.js';
import type { Ollama } from '../core/ollama.js';
import { contextFor, rewrite } from '../core/rewrite.js';
import type { Settings } from '../core/settings.js';
import type { Style } from '../core/styles.js';
import { mixedTrack, speakerLabels } from '../core/voices.js';
import { sameSound } from '../core/wav.js';
import { convertAudio } from './convert.js';
import { closePlayback } from './playback.js';
import type { Voices } from './voices.js';

interface JobContext {
  store: MeetingStore; settings: Settings; modelsDir: string;
  /** Finds a model that passed the open-source rule. */
  model(id: string): ModelEntry | undefined;
  /** The model that tells speakers apart, if it is installed. */
  speakerModel(): ModelEntry | undefined;
  voices: Voices;
  rewriter(id: string): Rewriter | undefined;
  style(id: string): Style | undefined;
  ollama(): Ollama;
}

interface Job extends JobState { styleId?: string; people?: number | null; speaker?: string }

/**
 * Works on one meeting at a time: makes transcripts, makes the audio files smaller afterwards, and rewrites transcripts.
 * Finished pieces are saved as they arrive, so a stopped transcription continues later.
 */
export class Jobs {
  private readonly queue: Job[] = [];
  /** The model that still occupies graphics memory. */
  private loaded: Rewriter | undefined;
  private abort = new AbortController();
  private closing = false;

  constructor(private readonly context: () => JobContext, private readonly changed: (meetings?: boolean) => void, private readonly failed: (text: string) => void) {
    // Unpacked audio from a transcription that was cut off.
    try { fs.rmSync(scratch(), { recursive: true, force: true }); } catch { /* tried again next time */ }
  }

  get states(): JobState[] { return this.queue.map(({ styleId: _, people: _p, speaker: _s, ...j }) => j); }

  has(meetingId: string): boolean { return this.queue.some((j) => j.meetingId === meetingId); }

  add(meetingId: string, modelId: string, language?: string): void {
    if (this.has(meetingId)) throw new Error('This meeting is still being worked on');
    const { store } = this.context(), meeting = store.get(meetingId);
    if (meeting.status === 'recording') throw new Error('This meeting is still being recorded');
    if (!meeting.durationMs) throw new Error('This meeting has no audio');
    language ??= meeting.language;
    this.usable(modelId, { language });
    store.update(meetingId, { language, status: 'transcribing', pendingModel: modelId, error: null });
    this.push({ kind: 'transcribe', meetingId, modelId });
  }

  /** Works on the transcript that is shown when the job starts. */
  addRewrite(meetingId: string, styleId: string, modelId: string): void {
    if (this.has(meetingId)) throw new Error('This meeting is still being worked on');
    const { store, settings, style, rewriter } = this.context();
    if (!settings.rewriting) throw new Error('Turn on Rewriting in Settings first');
    if (!store.get(meetingId).activeTranscript) throw new Error('This meeting has no transcript yet');
    if (!style(styleId)) throw new Error('That style no longer exists');
    if (!rewriter(modelId)) throw new Error(`The model "${modelId}" is not in the list of allowed models`);
    this.push({ kind: 'rewrite', meetingId, modelId, styleId });
  }

  /** Works on the voices of the transcript that is shown: who says each line, or what one speaker sounds like. */
  addVoices(meetingId: string, task: { people: number | null } | { speaker: string }): void {
    if (this.has(meetingId)) throw new Error('This meeting is still being worked on');
    const { store, speakerModel } = this.context(), model = speakerModel();
    if (!store.get(meetingId).activeTranscript) throw new Error('This meeting has no transcript yet');
    if (!model) throw new Error('Telling speakers apart needs the voice model. You can download it on the Models page');
    this.push({ kind: 'speaker' in task ? 'voiceprint' : 'speakers', meetingId, modelId: model.id, ...task });
  }

  private push(job: Pick<Job, 'kind' | 'meetingId' | 'modelId' | 'styleId' | 'people' | 'speaker'>): void {
    this.queue.push({ ...job, state: 'waiting', done: 0, total: 0 });
    this.changed();
    void this.next();
  }

  cancel(meetingId: string): void {
    const at = this.queue.findIndex((j) => j.meetingId === meetingId), job = this.queue[at];
    if (!job) return;
    if (job.state === 'running') { this.abort.abort(new Error('Cancelled')); return; }
    this.queue.splice(at, 1);
    this.settle(job, null);
    this.changed();
  }

  cancelRewrites(): void { for (const j of this.queue.filter((j) => j.kind === 'rewrite')) this.cancel(j.meetingId); }

  /** Leaves unfinished meetings marked, so they continue at the next start. */
  shutdown(): void {
    this.closing = true;
    this.queue.splice(1);
    this.abort.abort(new Error('The app closed'));
  }

  /** Continues work that was interrupted when the app last closed. */
  resume(): void {
    const { store } = this.context();
    for (const m of store.list().meetings) {
      if (m.status === 'transcribing') try { this.add(m.id, m.pendingModel ?? ''); } catch (e) { this.settle({ kind: 'transcribe', meetingId: m.id }, message(e)); }
      else if (m.shrinkAudio) this.push({ kind: 'shrink', meetingId: m.id, modelId: null });
    }
  }

  private usable(modelId: string, meeting: Pick<Meeting, 'language'>): ModelEntry {
    const { model, modelsDir } = this.context(), entry = model(modelId);
    if (!entry) throw new Error(`The model "${modelId}" is not in the list of allowed models`);
    if (!entry.languages.includes(meeting.language)) throw new Error(`${entry.name} does not support this language`);
    if (modelState(entry, modelsDir) !== 'ready') throw new Error(`${entry.name} is not installed. Download it on the Models page`);
    return entry;
  }

  /** Puts a meeting that got no new transcript, or keeps its larger audio, back into a resting state. */
  private settle({ kind, meetingId }: Pick<JobState, 'kind' | 'meetingId'>, error: string | null): void {
    const { store } = this.context();
    try {
      if (kind === 'speakers' || kind === 'voiceprint') { if (error) this.failed(`${kind === 'speakers' ? 'The speakers' : 'The voice'} in "${store.get(meetingId).title}" could not be ${kind === 'speakers' ? 'told apart' : 'saved'}: ${error}`); return; }
      if (kind === 'rewrite') { if (error) this.failed(`"${store.get(meetingId).title}" was not rewritten: ${error}`); return; }
      if (kind === 'shrink') { store.update(meetingId, { shrinkAudio: false }); return; }
      const { activeTranscript } = store.get(meetingId), finished = activeTranscript && store.transcript(meetingId, activeTranscript)?.kind !== 'live';
      store.update(meetingId, { status: error ? 'needs-attention' : finished ? 'ready' : 'recorded', error, pendingModel: null });
    } catch { /* the meeting was deleted */ }
  }

  private async next(): Promise<void> {
    const job = this.queue[0];
    if (!job || job.state === 'running' || this.closing) return;
    job.state = 'running';
    const { signal } = this.abort = new AbortController();
    try {
      await (job.kind === 'transcribe' ? this.transcribe(job, signal) : job.kind === 'shrink' ? this.shrink(job, signal) : job.kind === 'rewrite' ? this.rewrite(job, signal) : this.voices(job, signal));
    } catch (e) {
      if (this.closing) return;
      if (job.kind === 'shrink' && !signal.aborted) console.error(`The audio stays as WAV: ${message(e)}`);
      this.settle(job, signal.aborted ? null : job.kind !== 'transcribe' ? message(e) : `Transcription failed: ${message(e)}`);
    }
    this.queue.shift();
    if (this.loaded && !this.queue.some((j) => j.kind === 'rewrite')) { void this.context().ollama().release(this.loaded).catch(() => { /* Ollama does it itself after two minutes */ }); this.loaded = undefined; }
    if (job.kind === 'transcribe' && this.shouldShrink(job.meetingId)) this.queue.unshift({ kind: 'shrink', meetingId: job.meetingId, modelId: null, state: 'waiting', done: 0, total: 0 });
    this.changed();
    void this.next();
  }

  private shouldShrink(meetingId: string): boolean {
    try { return this.context().store.get(meetingId).shrinkAudio; } catch { return false; }
  }

  private async transcribe(job: JobState, signal: AbortSignal): Promise<void> {
    const { store, settings, modelsDir } = this.context();
    const meeting = store.get(job.meetingId), folder = store.folder(meeting.id), model = this.usable(job.modelId!, meeting);
    const speakers = this.speakerJob(settings.separateSpeakers);
    const how = { language: meeting.language, pauseSeconds: settings.pauseSeconds, maxPieceSeconds: settings.maxPieceSeconds, speechThreshold: settings.speechThreshold };
    const progress = new Progress(path.join(folder, 'transcripts', `partial_${model.id}.jsonl`), JSON.stringify({ ...how, runtime: model.runtime, ...(speakers ? { speakers: speakers.model.id } : {}) }));
    try {
      const pieces: Piece[] = [];
      const { stats, names } = await this.speech('finished', {
        ...how, speakers, model, modelDir: path.join(modelsDir, model.id), threads: settings.threads, done: progress.pieces, parts: await readableParts(meeting, folder, signal),
      }, signal, (m) => {
        if (m.type === 'speakers') Object.assign(job, { listening: true, done: m.done, total: m.total });
        if (m.type === 'plan') Object.assign(job, { listening: false, done: 0, total: m.pieces });
        if (m.type === 'piece') { pieces.push(m.piece); progress.add(m.piece); job.done++; }
        this.changed(false);
      });

      const correct = corrector(settings.corrections), base = Object.fromEntries(meeting.tracks.map((t) => [t.id, t.label])), mixed = mixedTrack(meeting.tracks.map((t) => t.id));
      const transcript = store.addTranscript(meeting.id, {
        kind: 'final', model: { id: model.id, name: model.name, licence: model.licence.spdx, runtime: model.runtime },
        recognised: names.filter((n) => n !== null),
        settings: { ...how, ...(names.length ? { speakers: names.length } : {}), threads: settings.threads, echoRemoval: settings.echoRemoval, transcribeSeconds: Math.round(stats.transcribeSeconds) },
        segments: mergeTracks(pieces.flatMap((p) => p.segments), settings.echoRemoval, base, speakerLabels(names, base[mixed!]!)).map((s) => ({ ...s, text: correct(s.text) })),
      });
      const shrinkAudio = settings.audioFormat === 'opus' && meeting.tracks.some((t) => t.parts.some((p) => p.file.endsWith('.wav')));
      store.update(meeting.id, { status: 'ready', error: null, pendingModel: null, activeTranscript: transcript.id, activeRewrite: null, shrinkAudio });
      progress.remove();
      this.rewriteAfter(meeting);
    } finally { fs.rmSync(scratch(), { recursive: true, force: true }); }
  }

  private speakerJob(wanted: boolean): SpeakerModel | null {
    const { settings, voices, modelsDir, speakerModel } = this.context(), model = wanted ? speakerModel() : undefined;
    if (!model) return null;
    let known: SpeakerModel['known'] = [];
    if (settings.rememberVoices) try { known = voices.known(model.id); } catch (e) { this.failed(message(e)); }
    return { model, dir: path.join(modelsDir, model.id), known };
  }

  private async voices(job: Job, signal: AbortSignal): Promise<void> {
    const { store, settings, voices } = this.context();
    const meeting = store.get(job.meetingId), folder = store.folder(meeting.id), transcript = store.transcript(meeting.id, meeting.activeTranscript ?? ''), speakers = this.speakerJob(true);
    if (!transcript) throw new Error('the transcript could not be read');
    if (!speakers) throw new Error('the voice model is not installed');
    const mixed = mixedTrack(meeting.tracks.map((t) => t.id))!, saving = job.kind === 'voiceprint';
    const own = transcript.segments.filter((s) => (saving ? s.speaker === job.speaker : s.track === mixed) && !s.echoOf);
    if (!own.length) throw new Error('nobody speaks there');
    const track = saving ? own[0]!.track : mixed;
    // Long lines describe a voice best, and a minute is enough.
    let left = 60_000;
    const lines = saving ? own.filter((s) => s.track === track).sort((a, b) => (b.endMs - b.startMs) - (a.endMs - a.startMs)).filter((s) => { const use = left > 0; left -= s.endMs - s.startMs; return use; }) : own;
    try {
      const task: VoiceTask = {
        task: job.kind as VoiceTask['task'], threads: settings.threads, pauseSeconds: settings.pauseSeconds, maxPieceSeconds: settings.maxPieceSeconds, speechThreshold: settings.speechThreshold,
        speakers: { ...speakers, ...(job.people ? { people: job.people } : {}) }, lines: lines.map(({ startMs, endMs }) => ({ startMs, endMs })),
        parts: (await readableParts({ ...meeting, tracks: meeting.tracks.filter((t) => t.id === track) }, folder, signal)).map((p) => ({ offsetMs: p.offsetMs, file: p.files[track]! })),
      };
      if (saving) {
        const { vector } = await this.speech('voiceprint', task, signal, () => { /* takes seconds */ });
        voices.remember(job.speaker!, speakers.model.id, vector);
        return;
      }
      const { voices: found, names } = await this.speech('labels', task, signal, (m) => { if (m.type === 'speakers') { job.done = m.done; job.total = m.total; this.changed(false); } });
      const labels = speakerLabels(names, meeting.tracks.find((t) => t.id === mixed)!.label), who = new Map(own.map((s, i) => [s.id, labels[found[i] ?? -1]]));
      const { kind, model, basedOn } = transcript;
      const saved = store.addTranscript(meeting.id, {
        kind: kind === 'live' ? 'edited' : kind, model, ...(basedOn ? { basedOn } : {}), recognised: names.filter((n) => n !== null), settings: { ...transcript.settings, speakers: names.length },
        segments: transcript.segments.map((s) => ({ ...s, speaker: who.get(s.id) ?? s.speaker })),
      });
      store.update(meeting.id, { activeTranscript: saved.id, activeRewrite: null });
    } finally { fs.rmSync(scratch(), { recursive: true, force: true }); }
  }

  private rewriteAfter(meeting: Meeting): void {
    const { settings, style, rewriter } = this.context(), styleId = settings.profiles.find((p) => p.id === meeting.profile)?.rewrite;
    if (settings.rewriting && settings.autoRewrite && styleId && style(styleId) && rewriter(settings.rewriteModel)) this.queue.push({ kind: 'rewrite', meetingId: meeting.id, modelId: settings.rewriteModel, styleId, state: 'waiting', done: 0, total: 0 });
  }

  private async rewrite(job: Job, signal: AbortSignal): Promise<void> {
    const { store, settings, ...context } = this.context();
    const meeting = store.get(job.meetingId), transcript = store.transcript(meeting.id, meeting.activeTranscript ?? ''), style = context.style(job.styleId ?? ''), model = context.rewriter(job.modelId ?? ''), ollama = context.ollama();
    if (!transcript) throw new Error('the transcript could not be read');
    if (!style || !model) throw new Error('the style or model no longer exists');
    await ollama.allowed(model);
    const started = Date.now(), temperature = settings.rewriteTemperature;
    this.loaded = model;
    const blocks = await rewrite({
      segments: transcript.segments, style, language: meeting.language, chunkWords: settings.rewriteWords, vocabulary: [...new Set(settings.corrections.map((c) => c.to).filter(Boolean))],
      ask: ({ attempt, ...question }) => ollama.ask(model, { ...question, signal, context: contextFor(style.structure), temperature: Math.min(1, temperature + attempt * 0.3), seed: 1 + attempt }),
      onProgress: (done, total) => { Object.assign(job, { done, total }); this.changed(false); },
    });
    if (!blocks.length) throw new Error('the transcript has no text');
    const { id, name, structure, write, prompt } = style;
    const saved = store.addRewrite(meeting.id, {
      transcript: transcript.id, style: { id, name, structure, write }, prompt, blocks,
      model: { id: model.id, name: model.name, licence: model.licence.spdx, runtime: `ollama ${model.ollama}` },
      settings: { temperature, words: settings.rewriteWords, seconds: Math.round((Date.now() - started) / 1000) },
    });
    store.update(meeting.id, { activeRewrite: saved.id });
  }

  /**
   * Replaces the WAV files with Opus files of about a tenth of the size. A WAV is deleted only after its Opus file was
   * read back and compared, and after meeting.json names the new files, so a crash at any point loses nothing.
   */
  private async shrink(job: JobState, signal: AbortSignal): Promise<void> {
    const { store } = this.context(), meeting = store.get(job.meetingId), folder = store.folder(meeting.id);
    const old = meeting.tracks.flatMap((t) => t.parts.map((p) => p.file)).filter((f) => f.endsWith('.wav'));
    job.total = old.length * 2;
    const smaller = (file: string) => file.replace(/\.wav$/, '.opus'), check = path.join(scratch(), 'check.wav');
    fs.mkdirSync(scratch(), { recursive: true });
    try {
      for (const file of old) {
        const wav = path.join(folder, file), opus = path.join(folder, smaller(file)), base = job.done;
        const options = { signal, onProgress: (share: number) => { job.done = base + share; this.changed(false); } };
        await convertAudio(wav, opus, 'opus', options);
        await convertAudio(opus, check, 'wav', { signal });
        job.done = base + 2;
        const problem = sameSound(wav, check);
        if (problem) throw new Error(`${file}: ${problem}`);
      }
      const { tracks } = store.get(meeting.id);
      store.update(meeting.id, { tracks: tracks.map((t) => ({ ...t, parts: t.parts.map((p) => ({ ...p, file: old.includes(p.file) ? smaller(p.file) : p.file })) })) });
      // The player may still have a file open. What cannot be deleted now is deleted at the next start.
      await closePlayback(meeting.id);
      let left = 0;
      for (const file of [...old, ...leftovers(folder)]) try { fs.rmSync(path.join(folder, file), { force: true }); } catch { left++; }
      if (!left) store.update(meeting.id, { shrinkAudio: false });
    } catch (e) {
      // The WAV files are still the ones in use, so the copies made so far are not needed.
      if (!this.closing) for (const file of old) if (store.get(meeting.id).tracks.some((t) => t.parts.some((p) => p.file === file))) fs.rmSync(path.join(folder, smaller(file)), { force: true });
      throw e;
    } finally { fs.rmSync(scratch(), { recursive: true, force: true }); }
  }

  /** Runs the speech process until it sends its result. */
  private speech<T extends SpeechMessage['type']>(result: T, job: TranscribeJob | VoiceTask, signal: AbortSignal, onMessage: (m: SpeechMessage) => void): Promise<Extract<SpeechMessage, { type: T }>> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const worker: UtilityProcess = utilityProcess.fork(path.join(app.getAppPath(), 'dist/workers/speech/main.js'), [], { serviceName: 'Speech' });
      signal.addEventListener('abort', () => { reject(signal.reason as Error); worker.kill(); }, { once: true });
      worker.on('spawn', () => {
        // Meetings and other programs come first.
        try { os.setPriority(worker.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* only affects speed */ }
        worker.postMessage(job);
      });
      worker.on('message', (m: SpeechMessage) => {
        if (signal.aborted) return;
        if (m.type === result) resolve(m as Extract<SpeechMessage, { type: T }>);
        else if (m.type === 'error') reject(new Error(m.message));
        else { try { onMessage(m); return; } catch (e) { reject(e as Error); } }
        worker.kill();
      });
      worker.on('exit', (code) => reject(new Error(`the speech process stopped unexpectedly (code ${code})`)));
    });
  }
}

const scratch = () => path.join(app.getPath('userData'), 'unpacked-audio');

/** WAV files whose Opus version is in use. */
function leftovers(folder: string): string[] {
  const audio = path.join(folder, 'audio'), all = new Set(fs.readdirSync(audio));
  return [...all].filter((f) => f.endsWith('.wav') && all.has(f.replace(/\.wav$/, '.opus'))).map((f) => `audio/${f}`);
}

/** The speech engines read WAV, so Opus files are unpacked first. */
async function readableParts(meeting: Meeting, folder: string, signal: AbortSignal): Promise<TranscribeJob['parts']> {
  const parts: TranscribeJob['parts'] = [];
  for (const [i, { offsetMs }] of meeting.tracks[0]!.parts.entries()) {
    const files: TranscribeJob['parts'][number]['files'] = {};
    for (const t of meeting.tracks) {
      const { file } = t.parts[i]!, source = path.join(folder, file);
      files[t.id] = source;
      if (file.endsWith('.wav')) continue;
      fs.mkdirSync(scratch(), { recursive: true });
      await convertAudio(source, files[t.id] = path.join(scratch(), `${path.basename(file)}.wav`), 'wav', { signal });
    }
    parts.push({ offsetMs, files });
  }
  return parts;
}

/** Finished pieces, one JSON line each, after a first line with the settings they were made with. */
class Progress {
  readonly pieces: Piece[] = [];
  private readonly saved: Set<string>;

  constructor(private readonly file: string, settings: string) {
    const [first, ...lines] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];
    if (first === settings) {
      for (const line of lines) try { this.pieces.push(JSON.parse(line) as Piece); } catch { /* the last line can be cut off */ }
    }
    this.saved = new Set(this.pieces.map((p) => p.key));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [settings, ...this.pieces.map((p) => JSON.stringify(p)), ''].join('\n'));
  }

  add(piece: Piece): void {
    if (!this.saved.has(piece.key)) fs.appendFileSync(this.file, `${JSON.stringify(piece)}\n`);
  }

  remove(): void { fs.rmSync(this.file, { force: true }); }
}
