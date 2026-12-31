import { isOnline, type Rewriter } from './catalogue.js';
import { message } from './files.js';

export const OLLAMA_ADDRESS = 'http://127.0.0.1:11434';

/** Transcripts may only be sent to a program on this computer, so any other address is refused. */
export function localAddress(address: string): string {
  let url: URL | undefined;
  try { url = new URL(address); } catch { /* refused below */ }
  if (url?.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Only an address on this computer is allowed, such as http://127.0.0.1:11434');
  return url.origin;
}

export type RewriterState = 'missing' | 'ready' | 'different';

interface Installed { name: string; digest: string; remote_host?: string; remote_model?: string }
interface Reply { error?: string; status?: string; digest?: string; total?: number; completed?: number; message?: { content?: string }; done?: boolean; done_reason?: string }

export interface AskOptions { system: string; prompt: string; schema: object; temperature: number; seed: number; context: number; maxTokens: number; signal: AbortSignal; onText?(length: number): void }

export class Ollama {
  readonly address: string;
  constructor(address: string) { this.address = localAddress(address); }

  private async request(route: string, body: object | null, signal?: AbortSignal, method = body ? 'POST' : 'GET'): Promise<Response> {
    let response: Response;
    try {
      // A redirect could lead to another computer.
      response = await fetch(`${this.address}${route}`, { method, redirect: 'error', ...(body ? { body: JSON.stringify(body) } : {}), signal: signal ?? AbortSignal.timeout(10_000) });
    } catch (e) {
      signal?.throwIfAborted();
      throw new OllamaMissing(`Ollama did not answer at ${this.address}: ${message(e)}`);
    }
    if (!response.ok) throw new Error(`Ollama: ${await response.json().then((r: Reply) => r.error, () => null) ?? `error ${response.status}`}`);
    return response;
  }

  /** Long work arrives as one JSON object per line. */
  private async *lines(route: string, body: object, signal: AbortSignal): AsyncGenerator<Reply> {
    const response = await this.request(route, body, signal);
    let rest = '';
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) if (line.trim()) {
        const reply = JSON.parse(line) as Reply;
        if (reply.error) throw new Error(`Ollama: ${reply.error}`);
        yield reply;
      }
    }
  }

  private async installed(): Promise<Installed[]> { return ((await (await this.request('/api/tags', null)).json()) as { models?: Installed[] }).models ?? []; }

  async states(rewriters: readonly Rewriter[]): Promise<Record<string, RewriterState>> {
    const installed = await this.installed();
    return Object.fromEntries(rewriters.map((r) => [r.id, state(r, installed.find((m) => m.name === r.ollama))]));
  }

  /** Checked before each use, because a name in Ollama can be made to point at another model, even an online one. */
  async allowed(rewriter: Rewriter): Promise<void> {
    const found = (await this.installed()).find((m) => m.name === rewriter.ollama), s = state(rewriter, found);
    if (s === 'missing') throw new Error(`${rewriter.name} is not installed. Download it on the Models page`);
    if (s === 'different') throw new Error(found?.remote_host || found?.remote_model ? `"${rewriter.ollama}" in Ollama is an online model, so it was refused` : `The "${rewriter.ollama}" in Ollama is not the version that was checked for this app. Download it again on the Models page`);
  }

  async download(rewriter: Rewriter, signal: AbortSignal, onProgress: (doneBytes: number, totalBytes: number) => void): Promise<void> {
    if (isOnline(rewriter.ollama)) throw new Error('Online models are not allowed');
    const files = new Map<string, number>();
    let last = '';
    for await (const r of this.lines('/api/pull', { model: rewriter.ollama }, signal)) {
      last = r.status ?? last;
      if (r.digest && r.total) files.set(r.digest, r.completed ?? 0);
      onProgress(Math.min(rewriter.bytes, [...files.values()].reduce((a, b) => a + b, 0)), rewriter.bytes);
    }
    if (last !== 'success') throw new Error('The download stopped before it was complete');
    await this.allowed(rewriter);
  }

  async remove(rewriter: Rewriter): Promise<void> { await this.request('/api/delete', { model: rewriter.ollama }, undefined, 'DELETE'); }

  /** One reply in the given JSON structure. */
  async ask(rewriter: Rewriter, { system, prompt, schema, temperature, seed, context, maxTokens, signal, onText }: AskOptions): Promise<unknown> {
    let text = '', reason: string | undefined;
    for await (const r of this.lines('/api/chat', {
      model: rewriter.ollama, stream: true, think: false, format: schema, keep_alive: '2m', options: { temperature, seed, num_ctx: context, num_predict: maxTokens },
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    }, signal)) {
      text += r.message?.content ?? '';
      onText?.(text.length);
      if (r.done) reason = r.done_reason;
    }
    if (reason !== 'stop') throw new BadReply('the reply was cut off');
    try { return JSON.parse(text); } catch { throw new BadReply('the reply was not in the requested structure'); }
  }

  /** Gives the graphics memory back at once. */
  async release(rewriter: Rewriter): Promise<void> { await this.request('/api/generate', { model: rewriter.ollama, keep_alive: 0 }); }
}

export class OllamaMissing extends Error {}
/** The model answered, but not usefully. Another try can help. */
export class BadReply extends Error {}

const state = (r: Rewriter, found: Installed | undefined): RewriterState =>
  (!found ? 'missing' : found.remote_host || found.remote_model || (r.digest && found.digest !== r.digest) ? 'different' : 'ready');
