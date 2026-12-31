import { BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AudioFormat } from '../convert/convert.js';
import { message, renameSafely } from '../core/files.js';

export interface ConvertOptions { signal?: AbortSignal; onProgress?(share: number): void }

/** 32 kbps keeps 16 kHz speech clear at about a seventh of the size. */
const OPUS_BITRATE = 32_000;

/**
 * Converts an audio or video file to 16 kHz mono. It runs in a hidden window, because Chromium has the codecs and a
 * damaged file can then crash nothing else. The output appears under its final name only when it is complete.
 */
export async function convertAudio(input: string, output: string, format: AudioFormat, { signal, onProgress }: ConvertOptions = {}): Promise<void> {
  signal?.throwIfAborted();
  const temporary = `${output}.tmp`;
  const from = fs.openSync(input, 'r');
  let to: number | undefined, window: BrowserWindow | undefined;
  try {
    to = fs.openSync(temporary, 'w');
    const target = to;
    window = new BrowserWindow({ show: false, webPreferences: { partition: 'convert', preload: path.join(path.join(__dirname, '../..'), 'dist/preload/convert.js'), backgroundThrottling: false } });
    const { webContents } = window;
    webContents.ipc.handle('read', async (_e, start: number, end: number) => {
      const data = new Uint8Array(end - start);
      return data.subarray(0, await new Promise<number>((resolve, reject) => { fs.read(from, data, 0, data.length, start, (e, n) => (e ? reject(e) : resolve(n))); }));
    });
    webContents.ipc.handle('write', (_e, data: Uint8Array, position: number) => new Promise<void>((resolve, reject) => { fs.write(target, data, 0, data.length, position, (e) => (e ? reject(e) : resolve())); }));
    webContents.ipc.on('progress', (_e, share: number) => onProgress?.(share));
    await window.loadFile(path.join(path.join(__dirname, '../..'), 'dist/web/convert/index.html'));
    await Promise.race([
      webContents.executeJavaScript(`convertAudio(${JSON.stringify(format)}, ${fs.fstatSync(from).size}, ${OPUS_BITRATE})`),
      new Promise((_, reject) => {
        webContents.once('render-process-gone', () => reject(new Error('The conversion stopped unexpectedly')));
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    ]);
    fs.fsyncSync(to);
    fs.closeSync(to);
    to = undefined;
    renameSafely(temporary, output);
  } catch (e) {
    if (to !== undefined) fs.closeSync(to);
    fs.rmSync(temporary, { force: true });
    throw signal?.aborted ? signal.reason : new Error(message(e).replace(/^(Error: )+/, ''));
  } finally {
    window?.destroy();
    fs.closeSync(from);
  }
}
