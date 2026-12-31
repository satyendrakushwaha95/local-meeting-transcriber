import fs from 'node:fs';

const RETRY_MS = [5, 20, 50, 100, 200];

/** Writes to a temporary file, forces it to disk, then renames it, so a crash never leaves half a file. */
export function writeFileSafely(file: string, data: string): void {
  const temporary = `${file}.tmp`;
  const fd = fs.openSync(temporary, 'w');
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  renameSafely(temporary, file);
}

export function renameSafely(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      // On Windows a virus scanner or search indexer can briefly hold files open.
      const wait = RETRY_MS[attempt];
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '') || wait === undefined) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

export const writeJsonSafely = (file: string, value: unknown) => writeFileSafely(file, `${JSON.stringify(value, null, 2)}\n`);

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
