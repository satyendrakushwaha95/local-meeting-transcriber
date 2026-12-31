import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import { writeJsonSafely } from '../core/files.js';
import { localIso } from '../core/meetings.js';
import { average, type KnownVoice } from '../core/voices.js';

const fileSchema = z.object({
  schemaVersion: z.literal(1),
  voices: z.array(z.object({ id: z.uuid(), name: z.string().min(1).max(60), model: z.string(), times: z.number().int().positive(), savedAt: z.iso.datetime({ offset: true }), data: z.string() })),
});
type Saved = z.infer<typeof fileSchema>['voices'][number];
export interface VoiceInfo { id: string; name: string; savedAt: string }
/** Windows and macOS keep the key, so another user or computer cannot read the voices. */
export interface Vault { isEncryptionAvailable(): boolean; encryptString(text: string): Buffer; decryptString(data: Buffer): string }

/** Voices that you asked to remember. A voiceprint can identify a person, so the file is encrypted for your account. */
export class Voices {
  constructor(private readonly file: string, private readonly vault: Vault) {}

  private read(): Saved[] {
    if (!fs.existsSync(this.file)) return [];
    try { return fileSchema.parse(JSON.parse(fs.readFileSync(this.file, 'utf8'))).voices; } catch { throw new Error('The remembered voices could not be read. Turn off "Remember voices" in Settings to delete them'); }
  }
  private write(voices: Saved[]): void { if (voices.length) writeJsonSafely(this.file, { schemaVersion: 1, voices }); else this.clear(); }
  private vector(v: Saved): number[] { return z.array(z.number()).parse(JSON.parse(this.vault.decryptString(Buffer.from(v.data, 'base64')))); }

  list(): VoiceInfo[] { try { return this.read().map(({ id, name, savedAt }) => ({ id, name, savedAt })).sort((a, b) => a.name.localeCompare(b.name)); } catch { return []; } }

  /** Voices made by another model cannot be compared. Ones that cannot be decrypted are skipped, for example after moving to a new computer. */
  known(model: string): KnownVoice[] {
    return this.read().filter((v) => v.model === model).flatMap((v) => { try { return [{ name: v.name, vector: this.vector(v) }]; } catch { return []; } });
  }

  /** The same name again makes the voice more exact. */
  remember(name: string, model: string, vector: number[]): void {
    if (!this.vault.isEncryptionAvailable()) throw new Error('This computer cannot encrypt the voice, so it was not saved');
    const all = this.read(), old = all.find((v) => v.name === name && v.model === model);
    let times = 1;
    if (old) try { const before = this.vector(old); times = Math.min(old.times, 9); vector = average([...Array<number[]>(times).fill(before), vector]); times++; } catch { /* replaced by the new one */ }
    const saved: Saved = { id: old?.id ?? crypto.randomUUID(), name, model, times, savedAt: localIso(), data: this.vault.encryptString(JSON.stringify(vector)).toString('base64') };
    this.write([...all.filter((v) => v !== old), saved]);
  }

  forget(id: string): void { this.write(this.read().filter((v) => v.id !== id)); }
  clear(): void { fs.rmSync(this.file, { force: true }); }
}
