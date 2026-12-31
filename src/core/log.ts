import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';
import { localIso } from './meetings.js';

const LIMIT = 1_000_000;

/** An installed app has no terminal, so problems also go to a file. At most two files of 1 MB are kept. */
export function logTo(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const level of ['warn', 'error'] as const) {
    const print = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      print(...args);
      try {
        if (fs.existsSync(file) && fs.statSync(file).size > LIMIT) fs.renameSync(file, `${file}.old`);
        fs.appendFileSync(file, `${localIso()} ${level} ${format(...args)}\n`);
      } catch { /* a problem with the log must not become a problem with the app */ }
    };
  }
}
