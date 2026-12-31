import fs from 'node:fs';
import { z } from 'zod';
import { message } from './files.js';

const fileName = z.string().regex(/^[\w][\w.-]*$/, 'must be a plain file name');
const licence = z.object({ spdx: z.string().min(1), url: z.url({ protocol: /^https$/ }) });

const modelSchema = z.strictObject({
  id: fileName,
  name: z.string().min(1),
  engine: z.enum(['tinyasr-wasm', 'sherpa-offline', 'sherpa-speakers']),
  architecture: z.enum(['tinyasr', 'qwen3-asr', 'whisper', 'campplus']),
  roles: z.array(z.enum(['live', 'final', 'speakers'])).min(1),
  languages: z.array(z.string().min(2)).min(1),
  licence,
  /** Other parts downloaded with the model. The open-source rule covers these too. */
  includes: z.array(z.object({ name: z.string(), licence })).default([]),
  runtime: z.string(),
  downloads: z.array(z.strictObject({
    url: z.url({ protocol: /^https$/ }), bytes: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/),
    saveAs: fileName.optional(), unpack: z.literal('tar.bz2').optional(),
  }).refine((d) => !d.saveAs !== !d.unpack, 'needs either saveAs or unpack')).min(1),
  files: z.record(z.string(), fileName),
});
export type ModelEntry = z.infer<typeof modelSchema>;

const rewriterSchema = z.strictObject({
  id: fileName,
  name: z.string().min(1),
  /** Exact name in Ollama. */
  ollama: z.string().regex(/^[\w][\w./-]*:[\w][\w.-]*$/, 'must be an exact Ollama name with a tag, such as qwen3.5:4b').refine((n) => !isOnline(n), 'runs on a server, not on this computer'),
  /** The version that was checked. An entry of your own may leave it out. */
  digest: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  bytes: z.number().int().positive(),
  licence,
});
/** A language model that rewrites transcripts. Ollama keeps and runs it. */
export type Rewriter = z.infer<typeof rewriterSchema>;

/** Ollama's online models send the text to a server. Their names end in "cloud", as in kimi-k3:cloud and gpt-oss:120b-cloud. */
export function isOnline(ollamaName: string): boolean { return /[:-]cloud$/i.test(ollamaName); }

const catalogueSchema = z.object({ schemaVersion: z.literal(1), models: z.array(z.unknown()).default([]), rewriters: z.array(z.unknown()).default([]) });
export const licencesSchema = z.object({ approved: z.array(z.string().min(1)).min(1) });

/** The open-source rule: why a model is refused, or null when it is allowed (docs/DESIGN.md, section 4.4). */
export function licenceProblem(model: Pick<ModelEntry, 'name' | 'licence'> & Partial<Pick<ModelEntry, 'includes'>>, approved: readonly string[]): string | null {
  for (const part of [{ name: model.name, licence: model.licence }, ...(model.includes ?? [])]) {
    if (!approved.includes(part.licence.spdx)) return `${part.name} uses the licence "${part.licence.spdx}", which is not on the approved open-source list`;
  }
  return null;
}

export interface Catalogue { models: ModelEntry[]; rewriters: Rewriter[]; problems: string[] }

/** Reads the built-in catalogue and the user's own entries. Bad or refused entries are reported and left out. */
export function loadCatalogue(builtIn: string, user: string, approved: readonly string[]): Catalogue {
  const models = new Map<string, ModelEntry>(), rewriters = new Map<string, Rewriter>(), problems: string[] = [];
  const add = <T extends ModelEntry | Rewriter>(raw: unknown, schema: z.ZodType<T>, to: Map<string, T>) => {
    const parsed = schema.safeParse(raw), id = (raw as { id?: unknown } | null)?.id;
    if (!parsed.success) { problems.push(`Model "${id}": ${z.prettifyError(parsed.error)}`); return; }
    const refused = licenceProblem(parsed.data, approved);
    if (refused) problems.push(refused);
    else if (models.has(parsed.data.id) || rewriters.has(parsed.data.id)) problems.push(`Model "${id}" is defined twice; the first is used`);
    else to.set(parsed.data.id, parsed.data);
  };
  for (const file of [builtIn, user]) {
    if (file === user && !fs.existsSync(file)) continue;
    try {
      const all = catalogueSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
      for (const raw of all.models) add(raw, modelSchema, models);
      for (const raw of all.rewriters) add(raw, rewriterSchema, rewriters);
    } catch (e) { problems.push(`${file}: ${message(e)}`); }
  }
  return { models: [...models.values()], rewriters: [...rewriters.values()], problems };
}
