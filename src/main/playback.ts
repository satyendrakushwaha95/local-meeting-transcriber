import { protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { MeetingStore } from '../core/meetings.js';

/** Must run before the app is ready. */
export const registerPlayback = () => protocol.registerSchemesAsPrivileged([{ scheme: 'audio', privileges: { standard: true, secure: true, stream: true } }]);

const open = new Map<fs.ReadStream, string>();

/** Windows does not move or delete a file that is open, and a paused player keeps its files open. */
export async function closePlayback(meetingId: string): Promise<void> {
  await Promise.all([...open].filter(([, id]) => id === meetingId).map(([stream]) => new Promise<void>((resolve) => { stream.once('close', resolve); stream.destroy(); })));
}

/** Gives the window the audio of a meeting, as audio://meeting/<meeting id>/<file name>. Nothing else can be read this way. */
export function servePlayback(store: () => MeetingStore): void {
  protocol.handle('audio', (request) => {
    try {
      const [, id, name] = new URL(request.url).pathname.split('/'), s = store();
      const part = s.get(id!).tracks.flatMap((t) => t.parts).find((p) => p.file === `audio/${name}`);
      if (!part) return new Response(null, { status: 404 });
      const file = path.join(s.folder(id!), part.file), { size } = fs.statSync(file);
      // The player asks for a range when you jump to another time.
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? ''), from = Number(range?.[1] ?? 0), to = Math.min(size - 1, Number(range?.[2] || size - 1));
      if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      const stream = fs.createReadStream(file, { start: from, end: to });
      open.set(stream, id!);
      stream.once('close', () => open.delete(stream));
      stream.on('error', () => undefined); // the player sees the audio end and reports it
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: range ? 206 : 200,
        headers: { 'content-type': name!.endsWith('.opus') ? 'audio/ogg' : 'audio/wav', 'accept-ranges': 'bytes', 'content-length': String(to - from + 1), ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) },
      });
    } catch { return new Response(null, { status: 404 }); }
  });
}
