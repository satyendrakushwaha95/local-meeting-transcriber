import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { SAMPLE_RATE } from './engine.js';
import { FLAG_KINDS } from './facts.js';
import { message, writeJsonSafely } from './files.js';
import { repairWav } from './wav.js';

export type TrackId = 'me' | 'others';
export const TRACK_LABELS: Record<TrackId, string> = { me: 'Me', others: 'Others' };

const trackId = z.enum(['me', 'others']);
const ms = z.number().int().nonnegative();
// These files can be edited or copied from elsewhere, so names in them must never lead outside the meeting folder.
const transcriptId = z.string().regex(/^[\w][\w.-]*$/);

export const meetingSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  title: z.string().max(200),
  startedAt: z.iso.datetime({ offset: true }),
  durationMs: ms,
  status: z.enum(['recording', 'recorded', 'transcribing', 'ready', 'needs-attention']),
  /** Why the meeting needs attention. */
  error: z.string().nullable().default(null),
  /** True when the app stopped unexpectedly during the recording and the audio was repaired. */
  recovered: z.boolean().default(false),
  language: z.string(),
  /** Profile the meeting was recorded with. */
  profile: z.string().nullable().default(null),
  tags: z.array(z.string()).default([]),
  tracks: z.array(z.object({ id: trackId, label: z.string(), parts: z.array(z.object({ file: z.string().regex(/^audio\/[\w][\w.-]*$/), offsetMs: ms })) })),
  /** Times with no audio, for example while the computer slept. */
  gaps: z.array(z.object({ startMs: ms, endMs: ms })).default([]),
  /** Model of an unfinished transcription, so it can continue after a restart. */
  pendingModel: z.string().nullable().default(null),
  activeTranscript: transcriptId.nullable().default(null),
  /** The rewrite that is shown, or null for the transcript itself. */
  activeRewrite: transcriptId.nullable().default(null),
  /** True from the final transcript until the audio has been converted to a smaller format. */
  shrinkAudio: z.boolean().default(false),
  /** Protects the audio from being deleted after a while. */
  keepAudio: z.boolean().default(false),
  /** When the audio was moved to the Recycle Bin because it was old enough. */
  audioRemovedAt: z.iso.datetime({ offset: true }).nullable().default(null),
});
export type Meeting = z.infer<typeof meetingSchema>;

export const segmentSchema = z.object({
  id: z.string(), track: trackId, speaker: z.string(), startMs: ms, endMs: ms, text: z.string(),
  echoOf: z.string().nullable().default(null),
  /** doubtful: far fewer words than the length suggests, or the same phrase over and over. */
  flags: z.array(z.enum(['doubtful'])).default([]),
});
export type TranscriptSegment = z.infer<typeof segmentSchema>;

export const transcriptSchema = z.object({
  schemaVersion: z.literal(1),
  id: transcriptId,
  kind: z.enum(['live', 'final', 'edited']),
  createdAt: z.iso.datetime({ offset: true }),
  model: z.object({ id: z.string(), name: z.string(), licence: z.string(), runtime: z.string() }),
  /** The version an edited transcript was made from. */
  basedOn: transcriptId.nullable().default(null),
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  /** Speakers that were named by their remembered voice, and not by you. */
  recognised: z.array(z.string()).default([]),
  segments: z.array(segmentSchema),
});
export type Transcript = z.infer<typeof transcriptSchema>;

export const BLOCK_KINDS = ['line', 'paragraph', 'overview', 'decision', 'action', 'question'] as const;
export const rewriteSchema = z.object({
  schemaVersion: z.literal(1),
  id: transcriptId,
  createdAt: z.iso.datetime({ offset: true }),
  /** The transcript version it was made from. */
  transcript: transcriptId,
  style: z.object({ id: z.string(), name: z.string(), structure: z.enum(['lines', 'paragraphs', 'summary']), write: z.enum(['spoken', 'en', 'hi']) }),
  /** The whole prompt, so the result can be explained after the style has changed. */
  prompt: z.string(),
  model: z.object({ id: z.string(), name: z.string(), licence: z.string(), runtime: z.string() }),
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  blocks: z.array(z.object({
    id: z.string(),
    kind: z.enum(BLOCK_KINDS),
    speaker: z.string().nullable().default(null),
    /** For an action: who does it and until when, if that was said. */
    who: z.string().nullable().default(null),
    due: z.string().nullable().default(null),
    text: z.string(),
    sourceSegments: z.array(z.string()).min(1),
    flags: z.array(z.object({ kind: z.enum(FLAG_KINDS), detail: z.string() })).default([]),
    /** You compared it with the original. */
    checked: z.boolean().default(false),
    /** What the model wrote, if you changed the text. */
    generated: z.string().nullable().default(null),
  })),
});
export type Rewrite = z.infer<typeof rewriteSchema>;
export type RewriteBlock = Rewrite['blocks'][number];

export interface DamagedMeeting { folder: string; problem: string }

/** Local time with its offset, so files make sense when read directly. */
export function localIso(date = new Date(), precise = false): string {
  const offset = -date.getTimezoneOffset(), two = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  return `${new Date(date.getTime() + offset * 60000).toISOString().slice(0, precise ? 23 : 19)}${offset < 0 ? '-' : '+'}${two(offset / 60)}:${two(offset % 60)}`;
}

const stamp = (iso: string) => iso.slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

const slug = (title: string) =>
  title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'meeting';

export interface NewMeeting { title: string; language: string; profile?: string | null; tracks: { id: TrackId; label?: string }[]; startedAt?: Date }

/** Meeting folders on disk. They are the only source of truth: a meeting is read again whenever its file changes. */
export class MeetingStore {
  private readonly folders = new Map<string, string>();
  private readonly read = new Map<string, { stamp: string; meeting: Meeting }>();

  constructor(readonly root: string) {}

  create({ title, language, profile = null, tracks, startedAt: at }: NewMeeting): Meeting {
    const startedAt = localIso(at);
    const base = path.join(this.root, `${startedAt.slice(0, 10)}_${startedAt.slice(11, 16).replace(':', '')}_${slug(title)}`);
    fs.mkdirSync(this.root, { recursive: true });
    let folder = base;
    for (let n = 2; ; n++) {
      try { fs.mkdirSync(folder); break; } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        folder = `${base}-${n}`;
      }
    }
    for (const sub of ['audio', 'transcripts', 'exports']) fs.mkdirSync(path.join(folder, sub));
    const meeting = meetingSchema.parse({
      schemaVersion: 1, id: crypto.randomUUID(), title, startedAt, durationMs: 0, status: 'recording', language, profile,
      tracks: tracks.map(({ id, label }) => ({ id, label: label ?? TRACK_LABELS[id], parts: [] })),
    });
    this.folders.set(meeting.id, folder);
    writeJsonSafely(path.join(folder, 'meeting.json'), meeting);
    return meeting;
  }

  list(): { meetings: Meeting[]; damaged: DamagedMeeting[] } {
    const meetings: Meeting[] = [], damaged: DamagedMeeting[] = [];
    this.folders.clear();
    if (!fs.existsSync(this.root)) return { meetings, damaged };
    for (const entry of fs.readdirSync(this.root, { withFileTypes: true })) {
      const folder = path.join(this.root, entry.name), file = path.join(folder, 'meeting.json');
      if (!entry.isDirectory() || !fs.existsSync(file)) continue;
      try {
        const meeting = this.readMeeting(file);
        if (this.folders.has(meeting.id)) throw new Error('This is a copy of another meeting in the same folder');
        this.folders.set(meeting.id, folder);
        meetings.push(meeting);
      } catch (e) { damaged.push({ folder, problem: message(e) }); }
    }
    meetings.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    return { meetings, damaged };
  }

  folder(id: string): string {
    if (!this.folders.has(id)) this.list();
    const folder = this.folders.get(id);
    if (!folder) throw new Error('That meeting no longer exists');
    return folder;
  }

  get(id: string): Meeting { return this.readMeeting(path.join(this.folder(id), 'meeting.json')); }

  /** Listing hundreds of meetings is frequent, so files that did not change are not parsed again. */
  private readMeeting(file: string): Meeting {
    const { mtimeMs, size } = fs.statSync(file), stamp = `${mtimeMs}:${size}`, known = this.read.get(file);
    if (known?.stamp === stamp) return known.meeting;
    const meeting = readMeeting(file);
    this.read.set(file, { stamp, meeting });
    return meeting;
  }

  update(id: string, change: Partial<Meeting>): Meeting {
    const next = meetingSchema.parse({ ...this.get(id), ...change, id });
    const file = path.join(this.folder(id), 'meeting.json');
    writeJsonSafely(file, next);
    this.read.delete(file); // two writes can share a time and size
    return next;
  }

  transcripts(id: string): Transcript[] {
    const dir = path.join(this.folder(id), 'transcripts');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      const parsed = transcriptSchema.safeParse(tryJson(path.join(dir, f)));
      return parsed.success ? [parsed.data] : [];
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  transcript(id: string, transcriptId: string): Transcript | undefined {
    const parsed = transcriptSchema.safeParse(tryJson(path.join(this.folder(id), 'transcripts', `${path.basename(transcriptId)}.json`)));
    return parsed.success ? parsed.data : undefined;
  }

  /** Adds a transcript as a new version; existing versions are never changed. */
  addTranscript(id: string, transcript: Omit<Transcript, 'schemaVersion' | 'id' | 'createdAt' | 'basedOn' | 'recognised'> & { basedOn?: string; recognised?: string[] }): Transcript {
    const createdAt = localIso(new Date(), true), dir = path.join(this.folder(id), 'transcripts'); // two versions can be made in one second
    const base = `${transcript.kind}_${transcript.model.id}_${stamp(createdAt)}`;
    let name = base;
    for (let n = 2; fs.existsSync(path.join(dir, `${name}.json`)); n++) name = `${base}-${n}`;
    const saved = transcriptSchema.parse({ ...transcript, schemaVersion: 1, id: name, createdAt });
    fs.mkdirSync(dir, { recursive: true });
    writeJsonSafely(path.join(dir, `${name}.json`), saved);
    return saved;
  }

  /** Changes when the transcript's file does. */
  transcriptStamp(id: string, transcriptId: string): number {
    return fs.statSync(path.join(this.folder(id), 'transcripts', `${path.basename(transcriptId)}.json`), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  }

  /**
   * Gives a speaker another name in a transcript and in what was written from it. This is the one change made to an
   * existing version: names are labels, and the words stay as they were. A name that exists already joins the two.
   */
  renameSpeaker(id: string, transcriptId: string, from: string, to: string): void {
    const transcript = this.transcript(id, transcriptId);
    if (!transcript?.segments.some((s) => s.speaker === from)) throw new Error('That speaker no longer exists');
    const folder = this.folder(id), name = (who: string | null) => (who === from ? to : who);
    writeJsonSafely(path.join(folder, 'transcripts', `${transcript.id}.json`), { ...transcript, recognised: transcript.recognised.filter((r) => r !== from && r !== to), segments: transcript.segments.map((s) => ({ ...s, speaker: name(s.speaker)! })) });
    // Only a label of ours is certain to mean this person inside a sentence.
    const inText = /^Speaker \d+$/.test(from) ? new RegExp(`\\b${from}\\b`, 'g') : null, swap = (text: string) => (inText ? text.replace(inText, () => to) : text);
    for (const r of this.rewrites(id)) if (r.transcript === transcript.id) {
      writeJsonSafely(path.join(folder, 'rewrites', `${r.id}.json`), { ...r, blocks: r.blocks.map((b) => ({ ...b, speaker: name(b.speaker), who: name(b.who), text: swap(b.text), generated: b.generated && swap(b.generated) })) });
    }
  }

  rewrites(id: string): Rewrite[] {
    const dir = path.join(this.folder(id), 'rewrites');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      const parsed = rewriteSchema.safeParse(tryJson(path.join(dir, f)));
      return parsed.success ? [parsed.data] : [];
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  rewrite(id: string, rewriteId: string): Rewrite | undefined {
    const parsed = rewriteSchema.safeParse(tryJson(path.join(this.folder(id), 'rewrites', `${path.basename(rewriteId)}.json`)));
    return parsed.success ? parsed.data : undefined;
  }

  addRewrite(id: string, rewrite: Omit<Rewrite, 'schemaVersion' | 'id' | 'createdAt'>): Rewrite {
    const createdAt = localIso(new Date(), true), dir = path.join(this.folder(id), 'rewrites'), base = `${rewrite.style.id}_${rewrite.model.id}_${stamp(createdAt)}`;
    let name = base;
    for (let n = 2; fs.existsSync(path.join(dir, `${name}.json`)); n++) name = `${base}-${n}`;
    const saved = rewriteSchema.parse({ ...rewrite, schemaVersion: 1, id: name, createdAt });
    fs.mkdirSync(dir, { recursive: true });
    writeJsonSafely(path.join(dir, `${name}.json`), saved);
    return saved;
  }

  /** Marks a passage as checked, or replaces its text with yours. The model's words are kept beside it. */
  reviewRewrite(id: string, rewriteId: string, blockId: string, change: { checked: boolean; text?: string | undefined }): void {
    const rewrite = this.rewrite(id, rewriteId), block = rewrite?.blocks.find((b) => b.id === blockId);
    if (!rewrite || !block) throw new Error('That text no longer exists');
    if (change.text !== undefined && change.text !== block.text) { block.generated ??= block.text; block.text = change.text; }
    block.checked = change.checked;
    writeJsonSafely(path.join(this.folder(id), 'rewrites', `${rewrite.id}.json`), rewrite);
  }

  /** Repairs meetings that were being recorded when the app stopped. Call once at startup, before recording. */
  recover(): Meeting[] {
    return this.list().meetings.filter((m) => m.status === 'recording').map((m) => {
      const folder = this.folder(m.id);
      let durationMs = 0, problem: string | null = null;
      for (const part of m.tracks.flatMap((t) => t.parts)) {
        try { durationMs = Math.max(durationMs, part.offsetMs + Math.round(repairWav(path.join(folder, part.file)) / SAMPLE_RATE * 1000)); }
        catch (e) { problem = `Part of the audio could not be repaired: ${message(e)}`; }
      }
      if (!durationMs) problem ??= 'The app stopped before any audio was recorded';
      return this.update(m.id, { status: problem ? 'needs-attention' : 'recorded', error: problem, durationMs, recovered: true });
    });
  }
}

function readMeeting(file: string): Meeting {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { schemaVersion?: number };
  if ((raw?.schemaVersion ?? 0) > 1) throw new Error('This meeting was saved by a newer version of the app');
  const parsed = meetingSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`meeting.json is not valid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function tryJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
