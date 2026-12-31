import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { message, writeFileSafely } from './files.js';

export const styleSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/),
  name: z.string().trim().min(1).max(60),
  /** lines: one output for each line. paragraphs: one for each paragraph of one speaker. summary: overview, decisions, actions, questions. */
  structure: z.enum(['lines', 'paragraphs', 'summary']),
  /** The language to write in; spoken means the one that was spoken. */
  write: z.enum(['spoken', 'en', 'hi']),
  prompt: z.string().trim().min(1).max(20_000),
});
export type Style = z.infer<typeof styleSchema>;
/** changed: a built-in style that you edited. */
export interface StyleInfo extends Style { builtIn: boolean; changed: boolean }

/** A style is a text file: a few "name: value" lines between --- marks, then the prompt. */
function parse(id: string, text: string): Style {
  const [, head, prompt] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text) ?? [];
  if (head === undefined) throw new Error('it must start with a block between --- lines');
  const values = Object.fromEntries(head.split(/\r?\n/).map((l) => { const at = l.indexOf(':'); return [l.slice(0, at).trim(), l.slice(at + 1).trim()]; }));
  const parsed = styleSchema.safeParse({ ...values, id, prompt: prompt!.replace(/\r\n/g, '\n') });
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  return parsed.data;
}

function read(dir: string, problems: string[]): Map<string, Style> {
  const styles = new Map<string, Style>();
  if (fs.existsSync(dir)) for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    try { const id = path.basename(file, '.md'); styles.set(id, parse(id, fs.readFileSync(path.join(dir, file), 'utf8'))); }
    catch (e) { problems.push(`The style file ${file} was left out: ${message(e)}`); }
  }
  return styles;
}

/** Built-in styles, and your own files: one with the name of a built-in style replaces it. */
export class Styles {
  constructor(private readonly builtIn: string, private readonly own: string) {}

  list(): { styles: StyleInfo[]; problems: string[] } {
    const problems: string[] = [], standard = read(this.builtIn, problems), mine = read(this.own, problems);
    const order = ['clean', 'readable', 'summary'], at = (id: string) => (order.indexOf(id) + 1 || 99);
    const styles = [...new Map([...standard, ...mine]).values()].map((s) => ({ ...s, builtIn: standard.has(s.id), changed: standard.has(s.id) && mine.has(s.id) }));
    return { styles: styles.sort((a, b) => at(a.id) - at(b.id) || a.name.localeCompare(b.name)), problems };
  }

  save(style: Style): void {
    const { id, name, structure, write, prompt } = styleSchema.parse(style);
    if (/[\r\n]/.test(name)) throw new Error('A name must be one line');
    fs.mkdirSync(this.own, { recursive: true });
    writeFileSafely(path.join(this.own, `${id}.md`), `---\nname: ${name}\nstructure: ${structure}\nwrite: ${write}\n---\n${prompt}\n`);
  }

  /** Deletes your own style, or brings a built-in one back to how it came. */
  remove(id: string): void { fs.rmSync(path.join(this.own, `${styleSchema.shape.id.parse(id)}.md`), { force: true }); }
}
