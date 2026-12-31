import fs from 'node:fs';
import path from 'node:path';
import type { Meeting, MeetingStore } from './meetings.js';

const DAY_MS = 86_400_000;

export const audioFiles = (m: Meeting, folder: string) => m.tracks.flatMap((t) => t.parts.map((p) => path.join(folder, p.file)));

/** Whether the audio can be played and transcribed again. It can also come back, if you restore it from the Recycle Bin. */
export function hasAudio(m: Meeting, folder: string): boolean {
  const files = audioFiles(m, folder);
  return files.length > 0 && files.every((f) => fs.existsSync(f));
}

/**
 * When the audio of a meeting may be deleted, or null for never. Counted from the newest transcript, not from the
 * meeting, so an old recording that you import today is not deleted today. Live text alone is not enough to delete it.
 */
export function audioUntil(store: MeetingStore, m: Meeting, days: number): Date | null {
  if (!days || m.keepAudio || m.audioRemovedAt || m.status !== 'ready' || m.shrinkAudio) return null;
  const made = store.transcripts(m.id).filter((t) => t.kind !== 'live').map((t) => Date.parse(t.createdAt));
  return made.length ? new Date(Math.max(...made) + days * DAY_MS) : null;
}

/** Meetings whose audio is due to be deleted. */
export const due = (store: MeetingStore, days: number, now = new Date()): Meeting[] =>
  (days ? store.list().meetings.filter((m) => { const until = audioUntil(store, m, days); return !!until && until <= now; }) : []);
