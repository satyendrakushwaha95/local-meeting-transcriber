import fs from 'node:fs';
import { SAMPLE_RATE } from './engine.js';

const HEADER = 44;

function header(dataBytes: number): Buffer {
  const h = Buffer.alloc(HEADER);
  h.write('RIFF', 0); h.writeUInt32LE(36 + dataBytes, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SAMPLE_RATE, 24); h.writeUInt32LE(SAMPLE_RATE * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(dataBytes, 40);
  return h;
}

/** 16-bit mono WAV that stays playable while it grows: flush() refreshes the header and forces data to disk. */
export class WavWriter {
  private readonly fd: number;
  private bytes = 0;

  constructor(file: string) {
    this.fd = fs.openSync(file, 'wx');
    fs.writeSync(this.fd, header(0), 0, HEADER, 0);
  }

  write(pcm: Int16Array): void {
    let done = 0;
    while (done < pcm.byteLength) done += fs.writeSync(this.fd, pcm, done, pcm.byteLength - done, HEADER + this.bytes + done);
    this.bytes += pcm.byteLength;
  }

  flush(): void {
    fs.writeSync(this.fd, header(this.bytes), 0, HEADER, 0);
    fs.fsyncSync(this.fd);
  }

  close(): void {
    try { this.flush(); } finally { fs.closeSync(this.fd); }
  }
}

/** Reads a recording piece by piece, so a long meeting never has to fit in memory. */
export class WavReader {
  readonly samples: number;
  private readonly fd: number;
  private readonly dataAt: number;

  constructor(file: string) {
    this.fd = fs.openSync(file, 'r');
    try {
      const { size } = fs.fstatSync(this.fd);
      const { at, bytes } = findAudio(this.fd, size);
      this.dataAt = at;
      // In our own files the size on disk is the truth: after a crash the header can be up to one flush behind.
      this.samples = Math.max(0, at === HEADER ? size - HEADER : Math.min(bytes, size - at)) >> 1;
    } catch (e) {
      fs.closeSync(this.fd);
      throw new Error(`${file}: ${e instanceof Error ? e.message : e}`);
    }
  }

  read(from: number, to: number): Float32Array {
    const start = Math.max(0, from), count = Math.max(0, Math.min(to, this.samples) - start);
    const pcm = new Int16Array(count);
    const got = fs.readSync(this.fd, pcm, 0, pcm.byteLength, this.dataAt + start * 2) >> 1;
    return Float32Array.from(pcm.subarray(0, got), (v) => v / 32768);
  }

  close(): void { fs.closeSync(this.fd); }
}

function findAudio(fd: number, size: number): { at: number; bytes: number } {
  const chunk = Buffer.alloc(24);
  const at = (position: number) => { fs.readSync(fd, chunk.fill(0), 0, 24, position); return { id: chunk.toString('latin1', 0, 4), bytes: chunk.readUInt32LE(4) }; };
  if (at(0).id !== 'RIFF' || chunk.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  for (let position = 12; position + 8 <= size;) {
    const { id, bytes } = at(position);
    if (id === 'fmt ') {
      const format = [chunk.readUInt16LE(8), chunk.readUInt16LE(10), chunk.readUInt32LE(12), chunk.readUInt16LE(22)];
      if (format.join() !== `1,1,${SAMPLE_RATE},16`) throw new Error('only 16 kHz mono 16-bit WAV files can be used');
    }
    if (id === 'data') return { at: position + 8, bytes };
    position += 8 + bytes + (bytes & 1);
  }
  throw new Error('the file has no audio');
}

/** Makes the header of an interrupted recording match its data. Returns the length in samples. */
export function repairWav(file: string): number {
  const fd = fs.openSync(file, 'r+');
  try {
    const samples = Math.max(0, fs.fstatSync(fd).size - HEADER) >> 1;
    fs.writeSync(fd, header(samples * 2), 0, HEADER, 0);
    fs.fsyncSync(fd);
    return samples;
  } finally { fs.closeSync(fd); }
}

/** Compares loudness over time, to check a converted copy. Returns what is wrong, or null when both sound the same. */
export function sameSound(original: string, copy: string): string | null {
  const a = new WavReader(original);
  try {
    const b = new WavReader(copy);
    try {
      if (Math.abs(a.samples - b.samples) > SAMPLE_RATE / 10) return `the copy is ${((b.samples - a.samples) / SAMPLE_RATE).toFixed(1)} s longer than the original`;
      let difference = 0, total = 0;
      const loudness = (r: WavReader, at: number) => { const x = r.read(at, at + SAMPLE_RATE); return Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / Math.max(1, x.length)); };
      for (let at = 0; at < a.samples; at += SAMPLE_RATE) {
        const x = loudness(a, at), y = loudness(b, at);
        difference += Math.abs(x - y);
        total += x;
      }
      // A nearly silent track has only faint noise, which Opus is free to change.
      const seconds = a.samples / SAMPLE_RATE;
      return difference > 0.2 * total + 0.001 * seconds ? 'the copy sounds different from the original' : null;
    } finally { b.close(); }
  } finally { a.close(); }
}
