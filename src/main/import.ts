import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLE_RATE } from '../core/engine.js';
import { renameSafely } from '../core/files.js';
import type { Meeting, MeetingStore } from '../core/meetings.js';
import type { Profile } from '../core/settings.js';
import { WavReader } from '../core/wav.js';
import { convertAudio, type ConvertOptions } from './convert.js';

const PREFIX = '.import-';

/** Makes a meeting from an audio or video file. The original file is only read. */
export async function importAudio(store: MeetingStore, file: string, profile: Profile, options: ConvertOptions): Promise<Meeting> {
  fs.mkdirSync(store.root, { recursive: true });
  // Beside the meetings, so the finished file can be moved into place at once. The meeting appears when it is complete.
  const converted = path.join(store.root, `${PREFIX}${crypto.randomUUID()}.wav`);
  try {
    await convertAudio(file, converted, 'wav', options);
    const audio = new WavReader(converted), { samples } = audio;
    audio.close();
    if (!samples) throw new Error('This file has no sound');
    const meeting = store.create({
      title: path.parse(file).name.slice(0, 200) || 'Imported', language: profile.language, profile: profile.id, startedAt: fs.statSync(file).mtime, tracks: [{ id: 'others', label: 'Speaker' }],
    });
    renameSafely(converted, path.join(store.folder(meeting.id), 'audio/others.001.wav'));
    return store.update(meeting.id, {
      status: 'recorded', durationMs: Math.round(samples / SAMPLE_RATE * 1000), tracks: [{ ...meeting.tracks[0]!, parts: [{ file: 'audio/others.001.wav', offsetMs: 0 }] }],
    });
  } finally { fs.rmSync(converted, { force: true }); }
}

/** Half-converted copies from an import that was cut off. */
export function removeUnfinishedImports(root: string): void {
  if (!fs.existsSync(root)) return;
  for (const name of fs.readdirSync(root)) if (name.startsWith(PREFIX)) fs.rmSync(path.join(root, name), { force: true });
}
