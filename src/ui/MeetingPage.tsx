import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { MeetingDetails } from '../core/api.js';
import { compareTranscripts, type Run } from '../core/compare.js';
import type { ExportFormat } from '../core/export.js';
import type { Rewrite, Transcript, TranscriptSegment } from '../core/meetings.js';
import { clock } from '../core/text.js';
import { dayLabel, spokenName, SYSTEM, timeLabel, type Call, type Data } from './client.js';
import { usePlayer, type PlayerState } from './player.js';
import { RewriteView, unchecked } from './RewriteView.js';
import { Speakers, speakersOf } from './Speakers.js';

const FORMATS: Record<ExportFormat, string> = { md: 'Markdown', txt: 'Plain text', srt: 'Subtitles (SRT)', vtt: 'Subtitles (VTT)' };

export function versionLabel(t: Transcript): string {
  const what = t.kind === 'live' ? 'Live text' : t.kind === 'edited' ? 'Edited' : t.model.name;
  const people = Number(t.settings['speakers'] ?? 0);
  return `${what}, ${dayLabel(t.createdAt)} ${timeLabel(t.createdAt)}${people > 1 ? `, ${people} voices` : ''}`;
}

/** Where a draft keeps a changed speaker, beside the changed text of the same line. */
const speakerOf = (segmentId: string) => `speaker:${segmentId}`;

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const rewriteLabel = (r: Rewrite) => `${r.style.name}, ${dayLabel(r.createdAt)} ${timeLabel(r.createdAt)}`;

/** Edits that are not saved yet. Kept outside the page, so leaving it or closing the app does not lose them. */
const drafts = {
  read(transcriptId: string): Record<string, string> | null { try { return JSON.parse(localStorage.getItem(`draft:${transcriptId}`) ?? 'null'); } catch { return null; } },
  write(transcriptId: string, draft: Record<string, string> | null) {
    if (draft && Object.keys(draft).length) localStorage.setItem(`draft:${transcriptId}`, JSON.stringify(draft));
    else localStorage.removeItem(`draft:${transcriptId}`);
  },
};

export function MeetingPage({ id, segmentId, data, call }: { id: string; segmentId?: string | undefined; data: Data; call: Call }) {
  const [details, setDetails] = useState<MeetingDetails | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [model, setModel] = useState('');
  const [spoken, setSpoken] = useState('');
  const [showEchoes, setShowEchoes] = useState(false);
  const [exported, setExported] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const [editing, setEditing] = useState<{ transcriptId: string; draft: Record<string, string> } | null>(null);
  const [showSpeakers, setShowSpeakers] = useState(false);
  const [style, setStyle] = useState('');
  const [rewriter, setRewriter] = useState('');
  const [beside, setBeside] = useState(true);
  const [onlyDoubtful, setOnlyDoubtful] = useState(false);
  const player = usePlayer(details?.hasAudio ? details.meeting : undefined);

  useEffect(() => {
    let current = true;
    void call('meeting', { id }).then((d) => { if (current && d) setDetails(d); });
    return () => { current = false; };
  }, [id, data.revision, call]);

  const active = details?.transcripts.find((t) => t.id === details.meeting.activeTranscript);
  useEffect(() => {
    const draft = active && drafts.read(active.id);
    setEditing(draft ? { transcriptId: active.id, draft } : null);
  }, [active?.id]);
  // A search result is a line of the transcript, so that is what must be on screen.
  const rewritten = details?.meeting.activeRewrite;
  useEffect(() => { if (segmentId && rewritten) void call('chooseRewrite', { id, rewriteId: null }); }, [segmentId, !details]);
  if (!details) return null;

  const { meeting, transcripts } = details, { state } = data;
  const job = state.jobs.find((j) => j.meetingId === id), transcribing = job?.kind === 'transcribe';
  const compared = transcripts.find((t) => t.id === other && t !== active);
  const language = spoken || meeting.language, languages = [...new Set([meeting.language, ...state.models.filter((m) => m.state === 'ready' && m.roles.includes('final')).flatMap((m) => m.languages)])];
  const usable = state.models.filter((m) => m.state === 'ready' && m.roles.includes('final') && m.languages.includes(language));
  const profiles = state.settings.profiles.filter((p) => p.language === language), preferred = (profiles.find((p) => p.id === meeting.profile) ?? profiles[0])?.final;
  const chosen = usable.find((m) => m.id === model) ?? usable.find((m) => m.id === preferred) ?? usable[0];
  const echoes = active?.segments.filter((s) => s.echoOf).length ?? 0;
  const { exportFormat } = state.settings;
  const rewrite = details.rewrites.find((r) => r.id === meeting.activeRewrite), source = rewrite && transcripts.find((t) => t.id === rewrite.transcript), doubts = rewrite ? unchecked(rewrite) : 0;
  const { rewriting } = state.settings;
  const writers = state.ollamaProblem || !rewriting ? [] : state.rewriters.filter((r) => r.state === 'ready'), writer = writers.find((r) => r.id === rewriter) ?? writers.find((r) => r.id === state.settings.rewriteModel) ?? writers[0];
  const suggested = state.settings.profiles.find((p) => p.id === meeting.profile)?.rewrite, chosenStyle = state.styles.find((s) => s.id === style) ?? state.styles.find((s) => s.id === suggested) ?? state.styles.find((s) => s.id === 'readable') ?? state.styles[0];
  // Subtitles need the exact times of the transcript.
  const formats = Object.entries(FORMATS).filter(([f]) => !rewrite || f === 'md' || f === 'txt'), format = formats.some(([f]) => f === exportFormat) ? exportFormat : 'md';

  async function rename() {
    if (title?.trim() && title.trim() !== meeting.title) await call('rename', { id, title });
    setTitle(null);
  }
  function edit(segment: TranscriptSegment, text: string, speaker = false) {
    setEditing((e) => {
      if (!e) return e;
      const key = speaker ? speakerOf(segment.id) : segment.id, { [key]: _, ...rest } = e.draft, draft = text === (speaker ? segment.speaker : segment.text) ? rest : { ...e.draft, [key]: text };
      drafts.write(e.transcriptId, draft);
      return { ...e, draft };
    });
  }
  async function saveEdits() {
    if (!editing) return;
    const edits = Object.entries(editing.draft).map(([key, value]) => (key.startsWith('speaker:') ? { segmentId: key.slice(8), speaker: value } : { segmentId: key, text: value }));
    if (edits.length) {
      await call('saveEdits', { id, transcriptId: editing.transcriptId, edits });
      const after = await call('meeting', { id });
      if (after?.meeting.activeTranscript === editing.transcriptId) return; // it failed, and the message says why
    }
    drafts.write(editing.transcriptId, null);
    setEditing(null);
  }
  function discard() { if (editing) drafts.write(editing.transcriptId, null); setEditing(null); }

  return (
    <article>
      <header>
        <h1 className="unseen">{meeting.title}</h1>
        <div className="heading"><input className="title" aria-label="Meeting title" value={title ?? meeting.title} maxLength={200} onChange={(e) => setTitle(e.target.value)} onBlur={() => void rename()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          {!editing && <><button onClick={() => void call('openFolder', { id })}>Open folder</button><button className="danger" disabled={!!job} onClick={() => void call('remove', { id })}>Delete</button></>}</div>
        <p className="about">{dayLabel(meeting.startedAt)}, {timeLabel(meeting.startedAt)} · {clock(meeting.durationMs)}{meeting.recovered && ' · recovered after an interruption'}
          {details.hasAudio && state.settings.deleteAudioDays > 0 && (meeting.keepAudio ? <> · audio is kept <button className="link" onClick={() => void call('keepAudio', { id, keep: false })}>Undo</button></>
            : details.audioUntil && <> · audio is deleted on {date(details.audioUntil)} <button className="link" onClick={() => void call('keepAudio', { id, keep: true })}>Keep it</button></>)}</p>
        {meeting.error && <p className="notice error">{meeting.error}</p>}
        {editing ? <div className="toolbar">
          <p>{Object.keys(editing.draft).length ? 'Unsaved changes' : 'Click any line to change it. An empty line is removed.'}</p>
          <span className="group files"><button onClick={discard}>Discard</button><button className="primary" onClick={() => void saveEdits()}>Save as new version</button></span>
        </div> : <>
        {active && (rewriting || details.rewrites.length > 0) && <div className="toolbar">
          <span className="views" role="group" aria-label="Show">
            <button aria-pressed={!rewrite} onClick={() => void call('chooseRewrite', { id, rewriteId: null })}>Transcript</button>
            <button aria-pressed={!!rewrite} disabled={!details.rewrites.length} onClick={() => { if (!rewrite) void call('chooseRewrite', { id, rewriteId: details.rewrites[0]!.id }); }}>Rewritten</button>
          </span>
          {rewriting && !job && (writer && chosenStyle ? <span className="group files">
            <label>Style<select value={chosenStyle.id} onChange={(e) => setStyle(e.target.value)}>{state.styles.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            {writers.length > 1 && <label>Rewriting model<select value={writer.id} onChange={(e) => setRewriter(e.target.value)}>{writers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
            <button className={active.kind !== 'live' && !details.rewrites.length ? 'primary' : ''} onClick={() => void call('rewrite', { id, styleId: chosenStyle.id, modelId: writer.id })}>Rewrite</button>
          </span> : <small className="files">{state.ollamaProblem ? 'Rewriting needs Ollama. See the Models page.' : 'To rewrite this, download a rewriting model on the Models page.'}</small>)}
        </div>}
        <div className="toolbar">
          {rewrite && <>
            <label>Version<select value={rewrite.id} onChange={(e) => void call('chooseRewrite', { id, rewriteId: e.target.value })}>{details.rewrites.map((r) => <option key={r.id} value={r.id}>{rewriteLabel(r)}{details.rewrites.some((o) => o.model.id !== r.model.id) && `, ${r.model.name}`}</option>)}</select></label>
            <label className="tick"><input type="checkbox" checked={beside} onChange={(e) => setBeside(e.target.checked)} />Show original</label>
            {(doubts > 0 || onlyDoubtful) && <label className="tick"><input type="checkbox" checked={onlyDoubtful} onChange={(e) => setOnlyDoubtful(e.target.checked)} />Only the {doubts} to check</label>}
          </>}
          {!rewrite && transcripts.length > 0 && <label>Version<select value={active?.id ?? ''} onChange={(e) => void call('chooseTranscript', { id, transcriptId: e.target.value })}>
            {transcripts.map((t) => <option key={t.id} value={t.id}>{versionLabel(t)}</option>)}
          </select></label>}
          {!rewrite && transcripts.length > 1 && <label>Compare with<select value={compared?.id ?? ''} onChange={(e) => setOther(e.target.value)}>
            <option value="">Nothing</option>
            {transcripts.filter((t) => t !== active).map((t) => <option key={t.id} value={t.id}>{versionLabel(t)}</option>)}
          </select></label>}
          {!rewrite && !job && chosen && details.hasAudio && meeting.durationMs > 0 && <span className="group">
            <label>Spoken<select value={language} onChange={(e) => setSpoken(e.target.value)}>{languages.map((l) => <option key={l} value={l}>{spokenName(l)}</option>)}</select></label>
            <label>Model<select value={chosen.id} onChange={(e) => setModel(e.target.value)}>{usable.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <button className={active && active.kind !== 'live' ? '' : 'primary'} onClick={() => void call('transcribe', { id, modelId: chosen.id, language })}>{active && active.kind !== 'live' ? 'Transcribe again' : 'Transcribe'}</button>
          </span>}
          <span className="group files">
            {active && <>
              <button aria-expanded={showSpeakers} onClick={() => setShowSpeakers(!showSpeakers)}>Speakers</button>
              {!rewrite && <button disabled={transcribing || !!compared} onClick={() => setEditing({ transcriptId: active.id, draft: {} })}>Edit</button>}
              <label>Export as<select value={format} onChange={(e) => void call('saveSettings', { exportFormat: e.target.value as ExportFormat })}>{formats.map(([f, name]) => <option key={f} value={f}>{name}</option>)}</select></label>
              <button onClick={() => void call('export', { id, format }).then((r) => setExported(r?.file ?? null))}>Export</button>
            </>}
          </span>
        </div></>}
        {showSpeakers && !editing && active && <Speakers details={details} transcript={(rewrite && source) || active} data={data} call={call} player={player} busy={!!job} />}
        {rewrite && rewrite.transcript !== meeting.activeTranscript && <p className="notice info">{source ? `This was made from another version of the transcript: ${versionLabel(source)}.` : 'The transcript this was made from no longer exists.'}</p>}
        {exported && <p className="notice info">Saved as {exported}. <button className="link" onClick={() => void call('showExport', { id, file: exported })}>Show in folder</button></p>}
        {job && <div className="job">
          <span>{job.state === 'waiting' ? 'Waiting for other work to finish' : job.kind === 'shrink' ? 'Making the audio files smaller' : job.kind === 'voiceprint' ? 'Saving the voice…' : job.kind === 'speakers' || job.listening ? `Telling speakers apart${job.total ? `: ${Math.round(100 * job.done / job.total)}%` : '…'}` : job.kind === 'rewrite' ? `Rewriting with ${state.rewriters.find((r) => r.id === job.modelId)?.name}${job.done ? `: ${Math.round(100 * job.done / job.total)}%` : '…'}` : job.total ? `Transcribing with ${state.models.find((m) => m.id === job.modelId)?.name}: ${Math.round(100 * job.done / job.total)}%` : 'Finding speech…'}</span>
          <progress aria-label="Progress" max={job.total || undefined} value={job.total && (job.done || job.kind !== 'rewrite') ? job.done : undefined} />
          <button onClick={() => void call('cancelTranscription', { id })}>Cancel</button>
        </div>}
        {!details.hasAudio && meeting.durationMs > 0 && meeting.status !== 'recording' && <p className="notice info">{meeting.audioRemovedAt ? `The audio was moved to the ${SYSTEM.bin} on ${date(meeting.audioRemovedAt)}, as your settings ask. The text is complete.` : 'The audio files are no longer in the meeting\'s folder, so it cannot be played or transcribed again.'}</p>}
        {details.hasAudio && meeting.durationMs > 0 && <PlayerBar player={player} durationMs={meeting.durationMs} />}
      </header>
      {rewrite && !editing ? <RewriteView key={rewrite.id} rewrite={rewrite} source={source} beside={beside} onlyDoubtful={onlyDoubtful} player={player} review={(b, checked, text) => void call('reviewRewrite', { id, rewriteId: rewrite.id, blockId: b.id, checked, ...(text ? { text } : {}) })} />
        : active && compared ? <Compare left={compared} right={active} onSeek={(ms) => player.seek(ms, true)} />
        : active ? <>
          {echoes > 0 && !editing && <label className="echoes"><input type="checkbox" checked={showEchoes} onChange={(e) => setShowEchoes(e.target.checked)} />Show {echoes} {echoes === 1 ? 'line' : 'lines'} your microphone picked up from the speakers</label>}
          <Lines transcript={active} showEchoes={showEchoes && !editing} draft={editing?.draft ?? null} edit={edit} target={segmentId} player={player} />
          {!active.segments.length && <p className="empty">No speech was found in this recording.</p>}
        </> : !job && <p className="empty">{usable.length ? 'This meeting has not been transcribed yet.' : 'To transcribe this meeting, download a model that supports its language on the Models page.'}</p>}
    </article>
  );
}

function PlayerBar({ player, durationMs }: { player: PlayerState; durationMs: number }) {
  if (player.failed) return <p className="notice error">The audio of this meeting could not be played.</p>;
  return (
    <div className="player">
      <button onClick={player.toggle} aria-label={player.playing ? 'Pause' : 'Play'}>{player.playing ? '❚❚' : '▶'}</button>
      <time>{clock(player.timeMs)}</time>
      <input type="range" aria-label="Position" min={0} max={durationMs} step={1000} value={player.timeMs} onChange={(e) => player.seek(Number(e.target.value))} aria-valuetext={clock(player.timeMs)} />
      <time>{clock(durationMs)}</time>
      <select aria-label="Speed" value={player.rate} onChange={(e) => player.setRate(Number(e.target.value))}>{[0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => <option key={r} value={r}>{r}×</option>)}</select>
    </div>
  );
}

function Lines({ transcript, showEchoes, draft, edit, target, player }: {
  transcript: Transcript; showEchoes: boolean; draft: Record<string, string> | null; edit(s: TranscriptSegment, text: string, speaker?: boolean): void; target: string | undefined; player: PlayerState;
}) {
  const list = useRef<HTMLOListElement>(null);
  const shown = useMemo(() => transcript.segments.filter((s) => showEchoes || !s.echoOf), [transcript, showEchoes]);
  const names = useMemo(() => speakersOf(transcript).map((p) => p.name), [transcript]);
  const started = player.playing || player.timeMs > 0;
  const current = started ? shown.findLast((s) => s.startMs <= player.timeMs + 50)?.id : undefined;
  const latest = useRef({ edit, player });
  latest.current = { edit, player };
  const actions = useMemo(() => ({ edit: (s: TranscriptSegment, text: string, speaker?: boolean) => latest.current.edit(s, text, speaker), seek: (ms: number) => latest.current.player.seek(ms, true) }), []);

  useEffect(() => { if (target) list.current?.querySelector(`[data-id="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'center' }); }, [target, transcript.id]);
  useEffect(() => { if (player.playing && current && !draft) list.current?.querySelector(`[data-id="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'nearest' }); }, [current]);

  return (
    <ol className="transcript" ref={list}>
      {shown.map((s) => <Line key={s.id} segment={s} current={s.id === current} found={s.id === target} text={draft ? draft[s.id] ?? s.text : null} speaker={draft?.[speakerOf(s.id)] ?? s.speaker} names={names} {...actions} />)}
    </ol>
  );
}

/** Drawn again only when it changes, because playback updates the page ten times a second. */
const Line = memo(function Line({ segment: s, current, found, text, speaker, names, edit, seek }: { segment: TranscriptSegment; current: boolean; found: boolean; text: string | null; speaker: string; names: string[]; edit(s: TranscriptSegment, text: string, speaker?: boolean): void; seek(ms: number): void }) {
  return (
    <li data-id={s.id} className={[s.track, s.echoOf && 'echo', current && 'current', found && 'found'].filter(Boolean).join(' ')} aria-current={current || undefined}>
      <button className="time" onClick={() => seek(s.startMs)} aria-label={`Play from ${clock(s.startMs)}`}>{clock(s.startMs)}</button>{text === null || names.length < 2 ? <b>{s.speaker}</b> : <select aria-label={`Speaker at ${clock(s.startMs)}`} value={speaker} onChange={(e) => edit(s, e.target.value, true)}>{names.map((n) => <option key={n}>{n}</option>)}</select>}
      {text === null ? <p>{s.text}{s.flags.includes('doubtful') && <small title="Few words were recognised for this length, or a phrase repeats"> Check this against the audio</small>}</p>
        : <textarea aria-label={`Text at ${clock(s.startMs)}`} value={text} rows={1} onChange={(e) => edit(s, e.target.value)} />}
    </li>
  );
});

function Compare({ left, right, onSeek }: { left: Transcript; right: Transcript; onSeek(ms: number): void }) {
  const rows = useMemo(() => compareTranscripts(left.segments, right.segments), [left, right]);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const changed = rows.filter((r) => r.changed).length;
  const text = (runs: Run[]) => runs.map((r, i) => <span key={i}>{i > 0 && ' '}{r.changed ? <mark>{r.text}</mark> : r.text}</span>);
  return (
    <section className="compare">
      <label className="echoes"><input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />Show only the {changed} of {rows.length} passages that differ</label>
      <table>
        <thead><tr><th><span className="unseen">Time and speaker</span></th><th scope="col">{versionLabel(left)}</th><th scope="col">{versionLabel(right)}</th></tr></thead>
        <tbody>{rows.filter((r) => r.changed || !onlyChanged).map((r, i) => <tr key={i} className={r.track}>
          <th scope="row"><button className="time" onClick={() => onSeek(r.startMs)} aria-label={`Play from ${clock(r.startMs)}`}>{clock(r.startMs)}</button>{r.speaker}</th><td>{text(r.left)}</td><td>{text(r.right)}</td>
        </tr>)}</tbody>
      </table>
    </section>
  );
}
