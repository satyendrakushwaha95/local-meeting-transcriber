import fs from 'node:fs';
import { z } from 'zod';
import { writeJsonSafely } from './files.js';

/** Every setting has a default, and a bad value falls back to it without affecting the others. */
const field = <T extends z.ZodType>(schema: T, value: z.output<T>) => schema.default(value as never).catch(value as never);
const number = (min: number, max: number, value: number) => field(z.number().min(min).max(max), value);
/** A bad entry in a list is left out, so one typing mistake in the file cannot lose the rest of the list. */
const list = <T extends z.ZodType>(item: T, value: z.output<T>[]) =>
  field(z.array(z.unknown()).max(1000).transform((all) => all.flatMap((v): z.output<T>[] => { const r = item.safeParse(v); return r.success ? [r.data] : []; })), value);

/** A named set of choices, picked when a recording starts. Model names may refer to models that are not installed. */
export const profileSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(60),
  language: z.string().min(2).max(12),
  /** Model for text during the meeting, or null for none. */
  live: z.string().max(100).nullable(),
  final: z.string().max(100),
  /** Style used when transcripts are rewritten automatically, and offered first. Null for none. */
  rewrite: z.string().max(60).nullable().default(null),
});
export type Profile = z.infer<typeof profileSchema>;

export const PROFILES: Profile[] = [
  { id: 'english', name: 'English meeting', language: 'en', live: 'tinyasr-en', final: 'qwen3-asr-0.6b-int8', rewrite: 'readable' },
  { id: 'hindi', name: 'Hindi + English meeting', language: 'hi', live: 'tinyasr-hi', final: 'tinyasr-hi', rewrite: null },
  { id: 'low-power', name: 'Low power, English', language: 'en', live: null, final: 'tinyasr-en', rewrite: null },
];

export const correctionSchema = z.object({ from: z.string().trim().min(1).max(100), to: z.string().trim().max(100) });
export type Correction = z.infer<typeof correctionSchema>;

export const settingsSchema = z.object({
  meetingsFolder: field(z.string(), ''),
  modelsFolder: field(z.string(), ''),
  /** Device name; empty means the system default. */
  microphone: field(z.string(), ''),
  systemSound: field(z.boolean(), true),
  echoCancellation: field(z.boolean(), true),
  noiseSuppression: field(z.boolean(), false),
  flushSeconds: number(0.5, 30, 2),
  consentReminder: field(z.boolean(), true),
  profiles: list(profileSchema, PROFILES).transform((p) => (p.length ? p : PROFILES)),
  profile: field(z.string(), 'english'),
  liveOnBattery: field(z.boolean(), true),
  autoTranscribe: field(z.boolean(), true),
  threads: field(z.number().int().min(1).max(32), 6),
  pauseSeconds: number(0.1, 3, 0.4),
  maxPieceSeconds: number(5, 28, 12),
  speechThreshold: number(0.05, 0.95, 0.5),
  echoRemoval: field(z.enum(['off', 'low', 'medium', 'high']), 'medium'),
  /** Gives each person on the other side their own name or number. Needs the voice model. */
  separateSpeakers: field(z.boolean(), true),
  /** Lets you save voices, so people are named automatically. Off by default, because a voiceprint can identify a person. */
  rememberVoices: field(z.boolean(), false),
  /** Words the models get wrong, and what they should be. */
  corrections: list(correctionSchema, []),
  /** Shows everything about rewriting. Off by default, because it needs Ollama and a large model. Ollama is not contacted while it is off. */
  rewriting: field(z.boolean(), false),
  /** Language model for rewriting. */
  rewriteModel: field(z.string().max(100), 'qwen3.5-4b'),
  autoRewrite: field(z.boolean(), false),
  /** Low keeps to what was said. Higher gives more varied wording, and more mistakes. */
  rewriteTemperature: number(0, 1, 0.1),
  /** Roughly how many words the model works on at a time. */
  rewriteWords: field(z.number().int().min(100).max(1000), 400),
  /** Only an address on this computer is accepted. */
  ollamaAddress: field(z.string().max(100), 'http://127.0.0.1:11434'),
  /** What the audio is kept as once a meeting has its final transcript. */
  audioFormat: field(z.enum(['opus', 'wav']), 'opus'),
  /** Days after the last transcript until the audio goes to the Recycle Bin. 0 is never. The text is always kept. */
  deleteAudioDays: field(z.number().int().min(0).max(3650), 0),
  exportFormat: field(z.enum(['md', 'txt', 'srt', 'vtt']), 'md'),
  exportTimestamps: field(z.boolean(), true),
  exportSpeakers: field(z.boolean(), true),
  /** Starts and stops a recording from any program. Empty means none. */
  shortcut: field(z.string().max(60), 'Ctrl+Alt+R'),
  keepInTray: field(z.boolean(), true),
  theme: field(z.enum(['system', 'light', 'dark']), 'system'),
  /** Percent of the normal size. */
  textSize: number(80, 200, 100),
  /** False until you have been through the first-run page. */
  setupDone: field(z.boolean(), false),
  /** Extra licences you accept, beyond config/licences.json. Edit the file to change this. */
  extraLicences: field(z.array(z.string()), []),
});
export type Settings = z.infer<typeof settingsSchema>;

export const activeProfile = (s: Pick<Settings, 'profiles' | 'profile'>): Profile => s.profiles.find((p) => p.id === s.profile) ?? s.profiles[0]!;

/** Reads settings.json. A damaged file is kept under another name and reported, never silently replaced. */
export function loadSettings(file: string): { settings: Settings; problem: string | null } {
  if (!fs.existsSync(file)) return { settings: settingsSchema.parse({}), problem: null };
  try {
    return { settings: settingsSchema.parse(upgrade(JSON.parse(fs.readFileSync(file, 'utf8')))), problem: null };
  } catch {
    const kept = file.replace(/\.json$/, `.damaged-${Date.now()}.json`);
    fs.renameSync(file, kept);
    return { settings: settingsSchema.parse({}), problem: `Your settings file could not be read, so defaults are in use. The old file is kept as ${kept}` };
  }
}

/**
 * Before profiles existed there was one language and one final model for each language. Before rewriting had its own
 * switch it was always there, so it stays on for people who let it run by itself.
 */
function upgrade(raw: { profiles?: unknown; language?: string; finalModels?: Record<string, string>; rewriting?: unknown; autoRewrite?: unknown }): unknown {
  if (raw.rewriting === undefined && raw.autoRewrite === true) raw = { ...raw, rewriting: true };
  if (raw.profiles || !raw.finalModels) return raw;
  const profiles = PROFILES.map((p) => (p.id === 'low-power' ? p : { ...p, final: raw.finalModels![p.language] ?? p.final }));
  return { ...raw, profiles, profile: raw.language === 'hi' ? 'hindi' : 'english' };
}

export const saveSettings = (file: string, settings: Settings) => writeJsonSafely(file, settings);
