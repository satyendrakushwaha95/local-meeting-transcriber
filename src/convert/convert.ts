/** Converts one audio file with the codecs built into Chromium. Reads and writes in pieces, so length does not matter. */
import { ALL_FORMATS, Conversion, CustomSource, Input, OggOutputFormat, Output, StreamTarget, WavOutputFormat } from 'mediabunny';

export type AudioFormat = 'opus' | 'wav';
export interface ConvertBridge {
  read(from: number, to: number): Promise<Uint8Array>;
  write(data: Uint8Array, position: number): Promise<void>;
  progress(share: number): void;
}

const { convert: files } = window as unknown as { convert: ConvertBridge };

async function convert(format: AudioFormat, size: number, bitrate: number): Promise<void> {
  const input = new Input({ formats: ALL_FORMATS, source: new CustomSource({ getSize: () => size, read: (from, to) => files.read(from, to) }) });
  if (!await input.canRead()) throw new Error('This is not an audio or video file the app can read');
  if (!(await input.getAudioTracks()).length) throw new Error('This file has no sound');
  const output = new Output({
    format: format === 'opus' ? new OggOutputFormat() : new WavOutputFormat(),
    target: new StreamTarget(new WritableStream({ write: ({ data, position }) => files.write(data, position) }), { chunked: true, chunkSize: 2 ** 20 }),
  });
  const conversion = await Conversion.init({
    input, output, tracks: 'primary', video: { discard: true },
    // 16 kHz mono is what the speech models use.
    audio: { codec: format === 'opus' ? 'opus' : 'pcm-s16', numberOfChannels: 1, sampleRate: 16000, forceTranscode: true, ...(format === 'opus' ? { bitrate } : {}) },
  });
  if (!conversion.isValid) throw new Error(`The sound in this file uses a format the app cannot read (${conversion.discardedTracks.map((t) => t.reason).join(', ')})`);
  conversion.onProgress = (share) => files.progress(share);
  await conversion.execute();
}

Object.assign(window, { convertAudio: convert });
