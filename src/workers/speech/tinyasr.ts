import fs from 'node:fs';
import zlib from 'node:zlib';
import type { LiveEvent, LiveSession, Segment, SpeechEngine, Word } from '../../core/engine.js';

type Event =
  | { type: 'commit' | 'replace'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'eou'; at: number; p: number };

type Fn = (...args: number[]) => number;
interface Exports {
  memory: WebAssembly.Memory;
  tinyasr_alloc: Fn; tinyasr_dealloc: Fn; tinyasr_load: Fn; tinyasr_clock: Fn;
  tinyasr_session_new: Fn; tinyasr_session_push: Fn; tinyasr_session_finish: Fn; tinyasr_session_free: Fn;
  tinyasr_file_new: Fn; tinyasr_file_push: Fn; tinyasr_file_next: Fn; tinyasr_file_finish: Fn; tinyasr_file_free: Fn;
}

const ERR = 512;
const GREEDY = 1;

export interface TinyAsrFiles { wasm: string; model: string; vad: string }

/** TinyASR through its own WebAssembly build. Calls block, so this must run in a worker process. */
export class TinyAsr implements SpeechEngine {
  private constructor(private readonly x: Exports, private readonly models: number) {}

  static load(files: TinyAsrFiles): TinyAsr {
    const module = new WebAssembly.Module(fs.readFileSync(files.wasm));
    const x = new WebAssembly.Instance(module, { env: { now: () => performance.now() / 1000 } }).exports as unknown as Exports;
    const self = new TinyAsr(x, 0);
    const models = self.withBytes(zlib.gunzipSync(fs.readFileSync(files.model)), (m, ml) =>
      self.withBytes(zlib.gunzipSync(fs.readFileSync(files.vad)), (v, vl) =>
        self.create((err) => x.tinyasr_load(m, ml, v, vl, err, ERR))));
    return new TinyAsr(x, models);
  }

  openLive(language: string, lowPower: boolean): LiveSession {
    const { x } = this;
    const session = this.withString(language, (l) =>
      this.create((err) => x.tinyasr_session_new(this.models, l, x.tinyasr_clock(), GREEDY, lowPower ? 1 : 0, err, ERR)));
    return {
      push: (audio) => toLive(JSON.parse(this.withAudio(audio, (p, n) => this.string(x.tinyasr_session_push(session, p, n))))),
      finish: () => {
        const events = toLive(JSON.parse(this.string(x.tinyasr_session_finish(session))));
        x.tinyasr_session_free(session);
        return events;
      },
    };
  }

  async transcribe(audio: Float32Array, language: string): Promise<Segment[]> {
    const { x } = this;
    const file = this.withString(language, (l) => this.create((err) => x.tinyasr_file_new(this.models, l, GREEDY, err, ERR)));
    const words: Word[] = [];
    const drain = () => { for (let r; (r = x.tinyasr_file_next(file)); ) words.push(...JSON.parse(this.string(r))); };
    try {
      for (let i = 0; i < audio.length; i += 160000) {
        this.withAudio(audio.subarray(i, i + 160000), (p, n) => x.tinyasr_file_push(file, p, n));
        drain();
      }
      x.tinyasr_file_finish(file);
      drain();
    } finally {
      x.tinyasr_file_free(file);
    }
    return sentences(words);
  }

  // The memory can grow (and its buffer be replaced) on any call, so views are created fresh each time.
  private bytes(): Uint8Array { return new Uint8Array(this.x.memory.buffer); }

  private string(p: number): string {
    if (!p) throw new Error('TinyASR returned nothing');
    const b = this.bytes();
    return Buffer.from(b.subarray(p, b.indexOf(0, p))).toString('utf8');
  }

  private withBytes<T>(data: Uint8Array, f: (p: number, n: number) => T): T {
    const p = this.x.tinyasr_alloc(data.length);
    try { this.bytes().set(data, p); return f(p, data.length); } finally { this.x.tinyasr_dealloc(p, data.length); }
  }

  private withString<T>(s: string, f: (p: number) => T): T {
    return this.withBytes(Buffer.from(`${s}\0`), f);
  }

  private withAudio<T>(audio: Float32Array, f: (p: number, n: number) => T): T {
    return this.withBytes(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength), (p) => f(p, audio.length));
  }

  private create(make: (err: number) => number): number {
    return this.withBytes(new Uint8Array(ERR), (err) => {
      const p = make(err);
      if (!p) throw new Error(`TinyASR: ${this.string(err)}`);
      return p;
    });
  }
}

const join = (words: Word[]) => words.map((w) => w.text).join(' ');

function toLive(events: Event[]): LiveEvent[] {
  const out: LiveEvent[] = [];
  for (const e of events) {
    if (e.type === 'eou') continue;
    if (e.type !== 'partial') { out.push(...sentences(e.words).map(({ start, end, text }) => ({ final: true, start, end, text }))); continue; }
    const words = [...e.open, ...e.tail];
    out.push({ final: false, text: join(words), start: words[0]?.start ?? 0, end: words.at(-1)?.end ?? 0 });
  }
  return out;
}

function sentences(words: Word[]): Segment[] {
  const out: Segment[] = [];
  let open: Word[] = [];
  words.forEach((w, i) => {
    open.push(w);
    const next = words[i + 1];
    if (!next || /[.?!।]$/.test(w.text) || next.start - w.end > 1.5) {
      out.push({ start: open[0]!.start, end: w.end, text: join(open), words: open });
      open = [];
    }
  });
  return out;
}
