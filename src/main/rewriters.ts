import type { RewriterInfo } from '../core/api.js';
import type { Catalogue, Rewriter } from '../core/catalogue.js';
import type { InstallProgress } from '../core/download.js';
import { message } from '../core/files.js';
import { Ollama, OllamaMissing, type RewriterState } from '../core/ollama.js';

const LOOKING = 'Looking for Ollama…';

/** Rewriting models, which Ollama downloads, keeps and runs. */
export class Rewriters {
  private readonly downloads = new Map<string, { abort: AbortController; progress: InstallProgress }>();
  private states: Record<string, RewriterState> = {};
  problem: string | null = LOOKING;

  constructor(private readonly context: () => { on: boolean; catalogue: Catalogue; address: string }, private readonly changed: () => void) {}

  get ollama(): Ollama { return new Ollama(this.context().address); }

  find(id: string): Rewriter | undefined { return this.context().catalogue.rewriters.find((r) => r.id === id); }

  isReady(id: string): boolean { return !this.problem && this.states[id] === 'ready'; }

  list(): RewriterInfo[] {
    return this.context().catalogue.rewriters.map((r) => ({ id: r.id, name: r.name, licence: r.licence, bytes: r.bytes, state: this.states[r.id] ?? 'missing', progress: this.downloads.get(r.id)?.progress ?? null }));
  }

  /** Asks Ollama what it has. Models can also be added or removed there, so this runs whenever the window comes to the front. */
  async refresh(): Promise<void> {
    if (!this.context().on) { this.problem = LOOKING; return; }
    const before = JSON.stringify([this.states, this.problem]);
    try {
      this.states = await this.ollama.states(this.context().catalogue.rewriters);
      this.problem = null;
    } catch (e) {
      this.problem = e instanceof OllamaMissing ? 'Rewriting needs Ollama, a free open-source program that runs language models on this computer. It is not running. Start it, or install it from ollama.com.' : message(e);
    }
    if (JSON.stringify([this.states, this.problem]) !== before) this.changed();
  }

  async install(rewriter: Rewriter): Promise<void> {
    if (this.downloads.has(rewriter.id)) return;
    const download = { abort: new AbortController(), progress: { stage: 'downloading', doneBytes: 0, totalBytes: rewriter.bytes } as InstallProgress };
    this.downloads.set(rewriter.id, download);
    this.changed();
    try {
      await this.ollama.download(rewriter, download.abort.signal, (doneBytes, totalBytes) => {
        if (doneBytes - download.progress.doneBytes < totalBytes / 500 && doneBytes < totalBytes) return;
        download.progress = { stage: 'downloading', doneBytes, totalBytes };
        this.changed();
      });
    } catch (e) {
      if (!download.abort.signal.aborted) throw e;
    } finally {
      this.downloads.delete(rewriter.id);
      await this.refresh();
      this.changed();
    }
  }

  cancel(id: string): void { this.downloads.get(id)?.abort.abort(); }
  cancelAll(): void { for (const id of this.downloads.keys()) this.cancel(id); }

  async remove(rewriter: Rewriter): Promise<void> { await this.ollama.remove(rewriter); await this.refresh(); }
}
