import fs from 'node:fs';
import path from 'node:path';
import type { ModelInfo } from '../core/api.js';
import type { Catalogue, ModelEntry } from '../core/catalogue.js';
import { downloadBytes, installModel, modelState, type InstallProgress } from '../core/download.js';

/** Installed models and running downloads. */
export class Models {
  /** One at a time, because models share files, and two downloads of one file would damage it. */
  private last: Promise<unknown> = Promise.resolve();
  private readonly downloads = new Map<string, { abort: AbortController; progress: InstallProgress }>();

  constructor(
    private readonly context: () => { catalogue: Catalogue; dir: string; approved: readonly string[] },
    private readonly changed: () => void) {}

  find(id: string): ModelEntry | undefined { return this.context().catalogue.models.find((m) => m.id === id); }

  /** The chosen final model for a language if it is installed, otherwise any installed one that can do it. */
  forLanguage(preferred: string, language: string): ModelEntry | undefined {
    const { catalogue, dir } = this.context();
    return catalogue.models.filter((m) => m.roles.includes('final') && m.languages.includes(language) && modelState(m, dir) === 'ready')
      .sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))[0];
  }

  /** The model for live text, or why it cannot be used. */
  forLive(id: string, language: string): { model: ModelEntry; modelDir: string } | { problem: string } {
    const model = this.find(id), { dir } = this.context();
    if (!model?.roles.includes('live')) return { problem: `This profile's live model "${id}" cannot transcribe live` };
    if (!model.languages.includes(language)) return { problem: `${model.name} does not support this profile's language, so there is no live text` };
    if (modelState(model, dir) !== 'ready') return { problem: `Live text needs ${model.name}. You can download it on the Models page` };
    return { model, modelDir: path.join(dir, model.id) };
  }

  /** The model that tells speakers apart, if it is installed. */
  forSpeakers(): ModelEntry | undefined {
    const { catalogue, dir } = this.context();
    return catalogue.models.find((m) => m.roles.includes('speakers') && modelState(m, dir) === 'ready');
  }

  list(): ModelInfo[] {
    const { catalogue, dir } = this.context();
    return catalogue.models.map((m) => ({
      id: m.id, name: m.name, roles: m.roles, languages: m.languages, licence: m.licence, bytes: downloadBytes(m),
      state: modelState(m, dir), progress: this.downloads.get(m.id)?.progress ?? null,
    }));
  }

  get busy(): boolean { return this.downloads.size > 0; }

  async install(id: string): Promise<void> {
    const model = this.find(id), { dir, approved } = this.context();
    if (!model) throw new Error('That model is not in the list of allowed models');
    if (this.downloads.has(id)) return;
    const download = { abort: new AbortController(), progress: { stage: 'waiting', doneBytes: 0, totalBytes: downloadBytes(model) } as InstallProgress };
    this.downloads.set(id, download);
    this.changed();
    const before = this.last, { promise, resolve } = Promise.withResolvers<void>();
    this.last = promise;
    try {
      await before;
      download.abort.signal.throwIfAborted();
      await installModel(model, dir, { approved, signal: download.abort.signal, onProgress: (p) => { download.progress = p; this.changed(); } });
    } catch (e) {
      if (!download.abort.signal.aborted) throw e;
    } finally {
      resolve();
      this.downloads.delete(id);
      this.changed();
    }
  }

  cancel(id: string): void { this.downloads.get(id)?.abort.abort(); }

  remove(id: string): void {
    const model = this.find(id);
    if (!model) throw new Error('That model is not in the list');
    fs.rmSync(path.join(this.context().dir, model.id), { recursive: true, force: true });
    this.changed();
  }
}
