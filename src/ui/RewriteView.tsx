import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { HEADINGS } from '../core/export.js';
import type { Flag } from '../core/facts.js';
import { sentences } from '../core/locate.js';
import type { Rewrite, RewriteBlock, Transcript, TranscriptSegment } from '../core/meetings.js';
import { clock } from '../core/text.js';
import { languageName } from './client.js';
import type { PlayerState } from './player.js';

const EXPLAIN: Record<Flag['kind'], (details: string) => string> = {
  'new-fact': (d) => `Not said here: ${d}`,
  'lost-fact': (d) => `Said, but missing: ${d}`,
  'lost-not': () => 'A “not” or “no” may be missing',
  'new-not': () => 'A “not” or “no” may have been added',
  'new-name': (d) => `Name not said here: ${d}`,
  'lost-name': (d) => `Name missing: ${d}`,
  'new-word': (d) => `Word not said here: ${d}`,
  length: () => 'Much shorter or longer than the original',
  language: (d) => `Changed to ${languageName(d)}`,
  unsupported: () => 'The original may not say this',
  failed: () => 'Not rewritten, because the model’s text was not reliable here',
};
/** One sentence for each kind of doubt. */
const explain = (flags: readonly Flag[]) => [...new Set(flags.map((f) => f.kind))].map((k) => EXPLAIN[k](flags.filter((f) => f.kind === k).map((f) => f.detail).join(', '))).join('. ');

export const unchecked = (r: Rewrite) => r.blocks.filter((b) => b.flags.length && !b.checked).length;

interface Actions { seek(ms: number): void; review(block: RewriteBlock, checked: boolean, text?: string): void }

export function RewriteView({ rewrite, source, beside, onlyDoubtful, player, review }: {
  rewrite: Rewrite; source: Transcript | undefined; beside: boolean; onlyDoubtful: boolean; player: PlayerState; review: Actions['review'];
}) {
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const segments = new Map(source?.segments.map((s) => [s.id, s]));
    return rewrite.blocks.map((block) => ({ block, lines: block.sourceSegments.flatMap((id) => segments.get(id) ?? []) }));
  }, [rewrite, source]);
  const shown = rows.filter((r) => !onlyDoubtful || (r.block.flags.length && !r.block.checked));
  const started = player.playing || player.timeMs > 0, summary = rewrite.style.structure === 'summary';
  const current = started && !summary ? shown.findLast((r) => (r.lines[0]?.startMs ?? Infinity) <= player.timeMs + 50)?.block.id : undefined;
  const latest = useRef({ player, review });
  latest.current = { player, review };
  const actions = useMemo<Actions>(() => ({ seek: (ms) => latest.current.player.seek(ms, true), review: (...all) => latest.current.review(...all) }), []);

  useEffect(() => { if (player.playing && current) list.current?.querySelector(`[data-id="${current}"]`)?.scrollIntoView({ block: 'nearest' }); }, [current]);

  return (
    <div className={`rewrite${beside ? ' beside' : ''}`} ref={list}>
      {summary && <p className="hint">The model can still misread who decided, does or pays something, above all in Hindi. Compare decisions and tasks with the original before you rely on them.</p>}
      {beside && shown.length > 0 && <div className="columns" aria-hidden><span>Original</span><span>{rewrite.style.name}</span></div>}
      {shown.map(({ block, lines }, i) => <div key={block.id}>
        {HEADINGS[block.kind] && block.kind !== shown[i - 1]?.block.kind && <h2>{HEADINGS[block.kind]}</h2>}
        <Row block={block} lines={lines} beside={beside} current={block.id === current} {...actions} />
      </div>)}
      {!shown.length && <p className="empty">Nothing left to check.</p>}
    </div>
  );
}

const Row = memo(function Row({ block, lines, beside, current, seek, review }: { block: RewriteBlock; lines: TranscriptSegment[]; beside: boolean; current: boolean } & Actions) {
  const [draft, setDraft] = useState<string | null>(null);
  const parts = useMemo(() => sentences(block.text, lines), [block.text, lines]);
  const start = lines[0]?.startMs ?? 0, doubtful = block.flags.length > 0 && !block.checked;
  function save() { if (draft?.trim() && draft.trim() !== block.text) review(block, true, draft.trim()); setDraft(null); }
  return (
    <section data-id={block.id} className={`block${current ? ' current' : ''}${doubtful ? ' doubtful' : ''}`} aria-current={current || undefined}>
      {beside && <ol className="original">{lines.map((s) => <li key={s.id} className={s.track}>
        <button className="time" onClick={() => seek(s.startMs)} aria-label={`Play the original from ${clock(s.startMs)}`}>{clock(s.startMs)}</button><p><b>{s.speaker}</b> {s.text}</p>
      </li>)}</ol>}
      <div className="result">
        {!beside && <button className="time" onClick={() => seek(start)} aria-label={`Play from ${clock(start)}`}>{clock(start)}</button>}
        <div>
          {draft === null ? <p>{(block.who ?? block.speaker) && <b className={lines[0]?.track}>{block.who ?? block.speaker} </b>}
            {parts.map((p, i) => <span key={i} className="sentence" title="Play" onClick={() => { if (p.source && !getSelection()?.toString()) seek(p.source.startMs); }}>{p.text}</span>)}
            {block.due && <span className="due"> {block.due}</span>}</p>
            : <textarea aria-label="Rewritten text" autoFocus value={draft} rows={1} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null); }} />}
          {doubtful && draft === null && <p className="doubt">{explain(block.flags)}</p>}
          <div className="review">
            {draft !== null ? <><button className="primary" onClick={save}>Save</button><button onClick={() => setDraft(null)}>Cancel</button></> : <>
              {doubtful && <button onClick={() => review(block, true)}>Looks right</button>}
              <button className="quiet" aria-label={`Change the text at ${clock(start)}`} onClick={() => setDraft(block.text)}>Change</button>
              {block.checked && <small>{block.generated ? 'Changed by you' : 'Checked by you'}</small>}
            </>}
          </div>
        </div>
      </div>
    </section>
  );
});
