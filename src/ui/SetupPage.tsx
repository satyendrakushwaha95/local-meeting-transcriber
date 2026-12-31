import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppState, ModelInfo, RewriterInfo } from '../core/api.js';
import type { TrackId } from '../core/meetings.js';
import { Meter } from './RecordingPage.js';
import { Microphones, Row } from './SettingsPage.js';
import { size, spokenName, SYSTEM, useLevel, type Call } from './client.js';

/** What someone needs before the first recording. Shown once, and again from Settings. */
export function SetupPage({ state, call, notices }: { state: AppState; call: Call; notices: ReactNode }) {
  const { settings: s } = state, heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  return (
    <main className="setup">
      {notices}
      <section className="page">
        <h1 ref={heading} tabIndex={-1}>Set up Meeting Transcriber</h1>
        <p>Meetings are recorded and transcribed on this computer. Nothing is uploaded. You can change all of this later in Settings.</p>

        <h2>Where meetings are kept</h2>
        <Row label="Meetings folder" hint={s.meetingsFolder}><button aria-label="Change meetings folder" onClick={() => void call('chooseFolder', { setting: 'meetingsFolder' })}>Change…</button></Row>
        <SyncWarning state={state} />

        <h2>Sound</h2>
        <AudioCheck state={state} call={call} />

        <h2>Languages</h2>
        <SpeechModels state={state} call={call} />

        <h2>Readable text and summaries <small>optional</small></h2>
        <RewritingSwitch state={state} call={call} />

        <div className="finish">
          <button className="primary" onClick={() => void call('saveSettings', { setupDone: true })}>Start using the app</button>
          <p className="hint">Downloads continue in the background.</p>
        </div>
      </section>
    </main>
  );
}

export const SyncWarning = ({ state }: { state: AppState }) => (state.meetingsSynced
  ? <p className="notice warning">This folder is inside OneDrive, so your recordings are uploaded to Microsoft. Choose another folder to keep them on this computer only.</p> : null);

const HEARD = 0.02, WAIT_MS = 8000;

/** Levels of the microphone and the computer's sound. Nothing is saved. */
export function AudioCheck({ state, call }: { state: AppState; call: Call }) {
  const level = useLevel(), [heard, setHeard] = useState<Partial<Record<TrackId, boolean>>>({}), [playedAt, setPlayedAt] = useState<number | null>(null);
  const { microphone, systemSound } = state.settings, running = state.audioTest;
  useEffect(() => () => { void call('stopAudioTest', undefined); }, [call]);
  // A change of device needs a new test.
  const used = useRef(microphone);
  useEffect(() => { if (used.current !== microphone) { used.current = microphone; if (running) start(); } }, [microphone]);
  useEffect(() => {
    if (!running || !level) return;
    setHeard((h) => { const next = { me: h.me || (level.peak.me ?? 0) > HEARD, others: h.others || (playedAt !== null && (level.peak.others ?? 0) > HEARD) }; return next.me === h.me && next.others === h.others ? h : next; });
  }, [level, running, playedAt]);

  function start() { setHeard({}); setPlayedAt(null); void call('startAudioTest', undefined); }
  function play() { setPlayedAt(level?.durationMs ?? 0); chime(); }
  const waited = level?.durationMs ?? 0;

  return <>
    <Row label="Microphone"><Microphones state={state} call={call} /></Row>
    {!running ? <div className="group"><button onClick={start}>Test microphone and sound</button><span className="hint">Nothing is recorded.</span></div> : <>
      <div className="levels">{(['me', 'others'] as const).map((track) => (track === 'me' || systemSound) && <div key={track} className="level">
        <Meter label={track === 'me' ? 'You' : 'Computer'} peak={level?.peak[track]} />
        <p role="status">{track === 'me'
          ? heard.me ? '✓ Your microphone works' : waited > WAIT_MS ? <>Nothing heard. Is it muted? <button className="link" onClick={() => void call('openSystemSettings', { page: 'microphone' })}>Check {SYSTEM.name} privacy settings</button></> : 'Say something'
          : heard.others ? '✓ The computer\'s sound is heard' : playedAt === null ? 'Play the test sound' : waited - playedAt > 3000 ? <>Nothing heard. Turn up the volume, then play it again{SYSTEM.name === 'macOS' && <>, or <button className="link" onClick={() => void call('openSystemSettings', { page: 'sound' })}>allow this app to record sound</button></>}</> : 'Listening…'}</p>
      </div>)}</div>
      <div className="group">{systemSound && <button onClick={play}>Play test sound</button>}<button onClick={() => void call('stopAudioTest', undefined)}>Stop test</button></div>
    </>}
  </>;
}

/** Two soft notes, made here so that no sound file is needed. */
function chime(): void {
  const audio = new AudioContext();
  [523, 784].forEach((frequency, i) => {
    const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + i * 0.35;
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.3, at + 0.03);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.6);
  });
  setTimeout(() => void audio.close(), 1500);
}

function SpeechModels({ state, call }: { state: AppState; call: Call }) {
  const { settings: s, models } = state;
  const languages = [...new Set(s.profiles.map((p) => p.language))], [chosen, setChosen] = useState(languages);
  const wanted = [...new Set(s.profiles.filter((p) => chosen.includes(p.language)).flatMap((p) => [p.live, p.final]))].flatMap((id) => models.filter((m) => m.id === id));
  if (s.separateSpeakers && chosen.length) wanted.push(...models.filter((m) => m.roles.includes('speakers')).slice(0, 1));
  const missing = wanted.filter((m) => m.state !== 'ready'), idle = missing.filter((m) => !m.progress);

  function choose(language: string, on: boolean) {
    const next = on ? [...chosen, language] : chosen.filter((l) => l !== language);
    setChosen(next);
    // The first profile offered beside Record should be one that you speak.
    const first = s.profiles.find((p) => next.includes(p.language));
    if (first && !next.includes(s.profiles.find((p) => p.id === s.profile)?.language ?? '')) void call('saveSettings', { profile: first.id });
  }

  return <>
    <p>What is spoken in your meetings? Each language needs its own open-source models.</p>
    <div className="ticks">{languages.map((l) => <label key={l} className="tick"><input type="checkbox" checked={chosen.includes(l)} onChange={(e) => choose(l, e.target.checked)} />{spokenName(l)}</label>)}</div>
    <ul className="models small">{wanted.map((m) => <Download key={m.id} model={m} call={call} purpose={m.roles.includes('speakers') ? 'Tells the people on the other side apart' : m.roles.includes('live') ? 'Text during the meeting, and a quick transcript' : 'The careful transcript afterwards'} />)}</ul>
    <div className="group">
      {idle.length > 0 && <button className="primary" onClick={() => idle.forEach((m) => void call('installModel', { id: m.id }))}>Download {size(idle.reduce((sum, m) => sum + m.bytes, 0))}</button>}
      {missing.length > 0 && <button onClick={() => void call('chooseFolder', { setting: 'modelsFolder' })}>Use models from a folder…</button>}
    </div>
    {!missing.length && wanted.length > 0 && <p className="ready">✓ Ready to transcribe</p>}
  </>;
}

const OLLAMA = <a href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a>;

/** Turns rewriting on or off. It needs things that are not part of this app, so turning it on explains them first. */
export function RewritingSwitch({ state, call }: { state: AppState; call: Call }) {
  const { rewriting, rewriteModel } = state.settings, question = useRef<HTMLDialogElement>(null), model = state.rewriters.find((r) => r.id === rewriteModel) ?? state.rewriters[0];
  return <>
    <Row label="Rewriting" hint="Turns a transcript into readable text or a summary. Needs Ollama, a separate free program.">
      <input type="checkbox" checked={rewriting} onChange={(e) => { if (e.target.checked) question.current?.showModal(); else void call('saveSettings', { rewriting: false }); }} />
    </Row>
    {rewriting && <RewritingSteps state={state} call={call} />}
    <dialog ref={question} className="wide" aria-labelledby="rewriting-title" onClose={(e) => { if (e.currentTarget.returnValue === 'on') void call('saveSettings', { rewriting: true }); e.currentTarget.returnValue = ''; }}>
      <form method="dialog">
        <h2 id="rewriting-title">Rewriting needs an extra program and model</h2>
        <p><b>Why:</b> the models in this app only write down what was said. Rewriting and summarising need a language model, which is too large to include. {OLLAMA}, a free open-source program, keeps and runs it on this computer.</p>
        <p><b>What you need to do:</b></p>
        <ol>
          <li>Install {OLLAMA} and start it.</li>
          <li>Come back here and press <b>Look again</b>.</li>
          <li>Download the model{model && <>, {model.name} ({size(model.bytes)})</>}.</li>
        </ol>
        <p className="hint">Your transcripts stay on this computer. Without a graphics card that has about 6 GB of memory, or a recent Mac, rewriting can be slow. Recording and transcription work without any of this.</p>
        <div className="actions"><button value="">Not now</button><button className="primary" value="on" autoFocus>Turn on</button></div>
      </form>
    </dialog>
  </>;
}

/** What is still missing before the first rewrite. */
function RewritingSteps({ state, call }: { state: AppState; call: Call }) {
  const model = state.rewriters.find((r) => r.id === state.settings.rewriteModel);
  if (state.ollamaProblem) return <div className="notice warning steps"><p><b>Step 1 of 2: Ollama.</b> {state.ollamaProblem}</p><p>Once {OLLAMA} is running, <button className="link" onClick={() => void call('checkOllama', undefined)}>Look again</button></p></div>;
  if (!model) return <p className="notice warning">The chosen rewriting model is not in the list. Choose another in Settings.</p>;
  if (model.state === 'ready') return <p className="ready">✓ Ready to rewrite. Open a meeting and press Rewrite.</p>;
  return <>
    <p>✓ Ollama is running. <b>Step 2 of 2:</b> download the model.{model.state === 'different' && ' Ollama has another version of it, which is not used.'}</p>
    <ul className="models small"><Download model={model} call={call} purpose="Rewrites transcripts, only when you ask" /></ul>
    {!model.progress && <div className="group"><button onClick={() => void call('installModel', { id: model.id })}>Download {size(model.bytes)}</button></div>}
  </>;
}

function Download({ model: m, call, purpose }: { model: ModelInfo | RewriterInfo; call: Call; purpose: string }) {
  return (
    <li>
      <div><h3>{m.name}</h3><p>{purpose} · <a href={m.licence.url} target="_blank" rel="noreferrer">{m.licence.spdx} licence</a></p></div>
      {m.progress ? <div className="job">
        <span>{m.progress.stage === 'waiting' ? 'Waiting…' : m.progress.stage === 'unpacking' ? 'Unpacking…' : `${size(m.progress.doneBytes)} of ${size(m.progress.totalBytes)}`}</span>
        <progress aria-label={`Download of ${m.name}`} max={m.progress.totalBytes} value={m.progress.stage === 'downloading' ? m.progress.doneBytes : undefined} />
        <button aria-label={`Cancel download of ${m.name}`} onClick={() => void call('cancelInstall', { id: m.id })}>Cancel</button>
      </div> : <div>{m.state === 'ready' ? <span className="ready">Installed</span> : size(m.bytes)}</div>}
    </li>
  );
}
