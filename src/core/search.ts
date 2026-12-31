import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Meeting, MeetingStore } from './meetings.js';
import { isHindi, soundKeys } from './sound.js';

export interface SearchHit { segmentId: string; startMs: number; speaker: string; /** Matches are between \u0001 and \u0002. */ text: string }
export interface SearchResult { meetingId: string; title: string; startedAt: string; hits: SearchHit[]; more: number }

const VERSION = 2, HITS_PER_MEETING = 3;

/**
 * Finds text in all meetings. The meeting folders are the truth and this database is only an index of them: it is
 * brought up to date from the folders, and replaced when it is damaged or from another version.
 */
export class SearchIndex {
  private db: DatabaseSync;
  private running: Promise<void> | undefined;
  private again = false;

  constructor(file: string) {
    try { this.db = open(file); } catch {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
      this.db = open(file);
    }
  }

  /** Reads only meetings that changed. Pauses between meetings, so the app stays responsive. */
  async sync(store: MeetingStore): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      do {
        this.again = false;
        await this.update(store);
      } while (this.again);
    })().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async update(store: MeetingStore): Promise<void> {
    const { meetings } = store.list(), known = new Map((this.db.prepare('SELECT id, signature FROM meetings').all() as { id: string; signature: string }[]).map((r) => [r.id, r.signature]));
    for (const m of meetings) {
      const signature = `${store.root}|${m.title}|${m.startedAt}|${m.activeTranscript}|${m.activeTranscript && store.transcriptStamp(m.id, m.activeTranscript)}`, same = known.get(m.id) === signature;
      known.delete(m.id);
      if (same) continue;
      try { this.put(store, m, signature); } catch { continue; } // deleted or replaced meanwhile; the next change tries again
      await new Promise((r) => setImmediate(r));
    }
    for (const id of known.keys()) this.db.prepare('DELETE FROM meetings WHERE id = ?').run(id);
  }

  private put(store: MeetingStore, m: Meeting, signature: string): void {
    const active = m.activeTranscript ? store.transcript(m.id, m.activeTranscript) : undefined;
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM meetings WHERE id = ?').run(m.id);
      this.db.prepare('INSERT INTO meetings (id, signature, title, started_at, sound) VALUES (?, ?, ?, ?, ?)').run(m.id, signature, m.title, m.startedAt, sound(m.title));
      const insert = this.db.prepare('INSERT INTO segments (meeting_id, segment_id, speaker, start_ms, text, sound) VALUES (?, ?, ?, ?, ?, ?)');
      for (const s of active?.segments ?? []) if (!s.echoOf) insert.run(m.id, s.id, s.speaker, s.startMs, s.text, sound(s.text));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  /** Meetings whose title or text has every word, in either script. The last letters of a word may be missing. Newest first. */
  search(query: string, limit = 50): SearchResult[] {
    const terms = split(query).slice(0, 12);
    if (!terms.length) return [];
    const match = terms.map((t) => `(${[`"${t}"*`, ...soundTerms(t).map(({ token, whole }) => `"${token}"${whole ? '' : '*'}`)].join(' OR ')})`).join(' AND ');
    const rows = this.db.prepare(`
      SELECT s.meeting_id AS meetingId, s.segment_id AS segmentId, s.start_ms AS startMs, s.speaker, s.text
      FROM segments_fts JOIN segments s ON s.rowid = segments_fts.rowid WHERE segments_fts MATCH ? ORDER BY s.start_ms LIMIT 5000`).all(match) as unknown as (SearchHit & { meetingId: string })[];
    const hits = Map.groupBy(rows, (r) => r.meetingId);
    for (const { id } of this.db.prepare('SELECT m.id FROM titles_fts JOIN meetings m ON m.rowid = titles_fts.rowid WHERE titles_fts MATCH ?').all(match) as { id: string }[]) if (!hits.has(id)) hits.set(id, []);
    const about = this.db.prepare('SELECT title, started_at AS startedAt FROM meetings WHERE id = ?');
    return [...hits].map(([meetingId, found]) => ({
      meetingId, ...(about.get(meetingId) as { title: string; startedAt: string }), more: Math.max(0, found.length - HITS_PER_MEETING),
      hits: found.slice(0, HITS_PER_MEETING).map(({ segmentId, startMs, speaker, text }) => ({ segmentId, startMs, speaker, text: mark(text, terms) })),
    })).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, limit);
  }

  close(): void { this.db.close(); }
}

const split = (text: string) => text.normalize('NFC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
// The private-use letter keeps these apart from real words. The script is part of the token, so that a word is matched
// by sound only in the other script.
const token = (key: string, hindi: boolean) => `\ue000${hindi ? 'h' : 'e'}${key}`;
const sound = (text: string) => split(text).flatMap((w) => soundKeys(w).map((k) => token(k, isHindi(w)))).join(' ');
const soundTerms = (term: string) => soundKeys(term).map((k) => ({ token: token(k, !isHindi(term)), whole: k.length < 4 || k.startsWith('0') }));

/** Puts \u0001 and \u0002 around the words that were searched for. */
function mark(text: string, terms: string[]): string {
  const plain = (w: string) => w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
  const wanted = terms.map((t) => ({ start: plain(t), sounds: soundTerms(t) }));
  return text.normalize('NFC').replace(/[\p{L}\p{M}\p{N}]+/gu, (w) => {
    const here = soundKeys(w).map((k) => token(k, isHindi(w)));
    return wanted.some((t) => plain(w).startsWith(t.start) || t.sounds.some((s) => here.some((k) => (s.whole ? k === s.token : k.startsWith(s.token))))) ? `\u0001${w}\u0002` : w;
  });
}

function open(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version && version !== VERSION) throw new Error('Another version');
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON');
    // Vowel signs and other marks belong to words; without them Hindi words would be cut apart.
    const tokens = `tokenize = "unicode61 categories 'L* N* Co Mn Mc'"`;
    if (!version) db.exec(`
      BEGIN;
      CREATE TABLE meetings (rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, signature TEXT NOT NULL, title TEXT NOT NULL, started_at TEXT NOT NULL, sound TEXT NOT NULL);
      CREATE TABLE segments (
        rowid INTEGER PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        segment_id TEXT NOT NULL, speaker TEXT NOT NULL, start_ms INTEGER NOT NULL, text TEXT NOT NULL, sound TEXT NOT NULL
      );
      CREATE INDEX segments_meeting ON segments(meeting_id);
      CREATE VIRTUAL TABLE titles_fts USING fts5(title, sound, content='meetings', content_rowid='rowid', ${tokens});
      CREATE VIRTUAL TABLE segments_fts USING fts5(text, sound, content='segments', content_rowid='rowid', ${tokens});
      CREATE TRIGGER meetings_added AFTER INSERT ON meetings BEGIN INSERT INTO titles_fts(rowid, title, sound) VALUES (new.rowid, new.title, new.sound); END;
      CREATE TRIGGER meetings_removed AFTER DELETE ON meetings BEGIN INSERT INTO titles_fts(titles_fts, rowid, title, sound) VALUES ('delete', old.rowid, old.title, old.sound); END;
      CREATE TRIGGER segments_added AFTER INSERT ON segments BEGIN INSERT INTO segments_fts(rowid, text, sound) VALUES (new.rowid, new.text, new.sound); END;
      CREATE TRIGGER segments_removed AFTER DELETE ON segments BEGIN INSERT INTO segments_fts(segments_fts, rowid, text, sound) VALUES ('delete', old.rowid, old.text, old.sound); END;
      PRAGMA user_version = ${VERSION};
      COMMIT;`);
    db.prepare('SELECT count(*) FROM segments_fts').get();
    return db;
  } catch (e) { db.close(); throw e; }
}
