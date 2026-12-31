import { useEffect, useRef, useState } from 'react';
import type { Meeting } from '../core/meetings.js';
import type { SearchResult } from '../core/search.js';
import { clock } from '../core/text.js';
import { dayLabel, timeLabel, useApp, useEvent, type Call, type Data } from './client.js';
import { MeetingPage } from './MeetingPage.js';
import { ModelsPage } from './ModelsPage.js';
import { RecordingPage } from './RecordingPage.js';
import { SettingsPage } from './SettingsPage.js';
import { SetupPage } from './SetupPage.js';

type Page = { name: 'home' | 'models' | 'settings' } | { name: 'meeting'; id: string; segmentId?: string | undefined };

const STATUS: Record<Meeting['status'], string> = { recording: 'Recording', recorded: 'Not transcribed', transcribing: 'Transcribing', ready: '', 'needs-attention': 'Needs attention' };

export function App() {
  const { data, error, clearError, call } = useApp();
  const [page, setPage] = useState<Page>({ name: 'home' });
  if (!data) return <main className="empty">{error ?? 'Opening…'}</main>;

  const { state, list } = data;
  const open = page.name === 'meeting' ? list.meetings.find((m) => m.id === page.id) : undefined;
  const notices = <div className="notices" role="status">
    {error && <p className="notice error">{error}<button onClick={clearError} aria-label="Dismiss">✕</button></p>}
    {state.notices.map((n) => <p key={n.id} className={`notice ${n.level}`}>{n.text}<button onClick={() => void call('dismissNotice', { id: n.id })} aria-label="Dismiss">✕</button></p>)}
  </div>;
  if (!state.settings.setupDone && !state.recording) return <SetupPage state={state} call={call} notices={notices} />;
  return (
    <div className="app">
      <Sidebar data={data} page={page} setPage={setPage} call={call} />
      <main>
        {notices}
        {page.name === 'models' ? <ModelsPage state={state} call={call} />
          : page.name === 'settings' ? <SettingsPage state={state} call={call} />
          : state.recording && (page.name !== 'meeting' || page.id === state.recording.meetingId) ? <RecordingPage title={state.recording.title} live={state.recording.live} call={call} onStop={(id) => setPage({ name: 'meeting', id })} id={state.recording.meetingId} />
          : open ? <MeetingPage key={open.id} id={open.id} segmentId={page.name === 'meeting' ? page.segmentId : undefined} data={data} call={call} />
          : <Welcome data={data} toModels={() => setPage({ name: 'models' })} />}
      </main>
    </div>
  );
}

const status = (m: Meeting) => (m.status === 'recorded' && m.activeTranscript ? 'Live text only' : STATUS[m.status]);

function Sidebar({ data: { state, list, revision }, page, setPage, call }: { data: Data; page: Page; setPage(p: Page): void; call: Call }) {
  const { settings, recording } = state;
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const reminder = useRef<HTMLDialogElement>(null);
  useEvent('askToRecord', () => { if (!recording && !reminder.current?.open) reminder.current?.showModal(); });

  async function record() {
    setBusy(true);
    const started = await call('startRecording', { title });
    setBusy(false);
    if (started) { setTitle(''); setPage({ name: 'home' }); }
  }

  return (
    <nav className="sidebar">
      {recording ? <button className="record on" onClick={() => setPage({ name: 'home' })}><i />Recording</button> : <>
        <label className="field">Meeting name<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Optional" maxLength={200} /></label>
        <label className="field">Profile<select value={settings.profile} onChange={(e) => void call('saveSettings', { profile: e.target.value })}>
          {settings.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <button className="record" disabled={busy} onClick={() => (settings.consentReminder ? reminder.current?.showModal() : void record())}><i />{busy ? 'Starting…' : 'Record'}</button>
      </>}
      <dialog ref={reminder} onClose={(e) => { if (e.currentTarget.returnValue === 'record') void record(); e.currentTarget.returnValue = ''; }}>
        <form method="dialog">
          <h2>Does everyone know you are recording?</h2>
          <p>In many places you must tell participants, or have their agreement. All computer sound is recorded, including music and notifications.</p>
          <div className="actions"><button value="cancel">Cancel</button><button className="primary" value="record" autoFocus>Start recording</button></div>
        </form>
      </dialog>

      <input type="search" aria-label="Search all meetings" placeholder="Search all meetings" value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} />
      {query.trim() ? <Results query={query} data={{ state, list, revision }} call={call} open={(id, segmentId) => setPage({ name: 'meeting', id, segmentId })} /> : <div className="meetings">
        {list.meetings.map((m, i) => {
          const day = dayLabel(m.startedAt), previous = list.meetings[i - 1];
          return <div key={m.id}>
            {(!previous || dayLabel(previous.startedAt) !== day) && <h3>{day}</h3>}
            <button className="meeting" aria-current={page.name === 'meeting' && page.id === m.id} onClick={() => setPage({ name: 'meeting', id: m.id })}>
              <b>{m.title}</b><small>{timeLabel(m.startedAt)}{m.durationMs ? ` · ${clock(m.durationMs)}` : ''}{status(m) && <em className={m.status}> · {status(m)}</em>}</small>
            </button>
          </div>;
        })}
        {list.damaged.map((d) => <p key={d.folder} className="damaged" title={d.problem}>Can't read {d.folder.split(/[\\/]/).at(-1)}</p>)}
      </div>}
      {state.importing ? <div className="importing"><span>Importing {state.importing.name}</span><progress aria-label="Import" value={state.importing.share} /><button onClick={() => void call('cancelImport', undefined)}>Cancel</button></div>
        : <button onClick={() => void call('importAudio', undefined).then((m) => { if (m) setPage({ name: 'meeting', id: m.id }); })}>Import a recording…</button>}
      <footer>
        <button aria-current={page.name === 'models'} onClick={() => setPage({ name: 'models' })}>Models</button>
        <button aria-current={page.name === 'settings'} onClick={() => setPage({ name: 'settings' })}>Settings</button>
      </footer>
    </nav>
  );
}

function Results({ query, data, call, open }: { query: string; data: Data; call: Call; open(id: string, segmentId?: string): void }) {
  const [results, setResults] = useState<SearchResult[] | null>(null);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => void call('search', { query }).then((r) => { if (current && r) setResults(r); }), 150);
    return () => { current = false; clearTimeout(timer); };
  }, [query, data.revision, call]);
  if (!results) return <div className="meetings" />;
  return (
    <div className="meetings results">
      {!results.length && <p>Nothing found. Every word must appear in the title or in one line of the text.</p>}
      {results.map((r) => <section key={r.meetingId}>
        <button className="meeting" onClick={() => open(r.meetingId, r.hits[0]?.segmentId)}><b>{r.title}</b><small>{dayLabel(r.startedAt)}</small></button>
        {r.hits.map((h) => <button key={h.segmentId} className="hit" onClick={() => open(r.meetingId, h.segmentId)}><small>{clock(h.startMs)} {h.speaker}</small><span>{found(h.text)}</span></button>)}
        {r.more > 0 && <p>and {r.more} more in this meeting</p>}
      </section>)}
    </div>
  );
}

/** The index marks matches with two control characters. */
const found = (text: string) => text.split('\u0001').map((part, i) => {
  if (!i) return part;
  const [match, rest] = part.split('\u0002');
  return <span key={i}><mark>{match}</mark>{rest}</span>;
});

function Welcome({ data: { state, list }, toModels }: { data: Data; toModels(): void }) {
  const ready = state.models.some((m) => m.state === 'ready');
  return (
    <section className="empty">
      <h1>{list.meetings.length ? 'Choose a meeting' : 'No meetings yet'}</h1>
      <p>{list.meetings.length ? 'Pick one from the list, or start a new recording.' : 'Press Record when your meeting starts. Your microphone and the computer\'s sound are saved as separate tracks, on this computer only.'}</p>
      {!ready && <p>You can record now, but transcription needs a model. <button className="link" onClick={toModels}>Download a model</button></p>}
    </section>
  );
}
