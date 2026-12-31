import { isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppState } from '../core/api.js';
import type { Correction, Profile, Settings } from '../core/settings.js';
import type { Style } from '../core/styles.js';
import { languageName, spokenName, SYSTEM, type Call } from './client.js';
import { AudioCheck, RewritingSwitch, SyncWarning } from './SetupPage.js';

export function SettingsPage({ state, call }: { state: AppState; call: Call }) {
  const { settings: s } = state;
  const save = (change: Partial<Settings>) => void call('saveSettings', change);

  const check = (key: 'systemSound' | 'echoCancellation' | 'noiseSuppression' | 'consentReminder' | 'autoTranscribe' | 'liveOnBattery' | 'keepInTray' | 'exportTimestamps' | 'exportSpeakers' | 'autoRewrite' | 'separateSpeakers') =>
    <input type="checkbox" checked={s[key]} onChange={(e) => save({ [key]: e.target.checked })} />;
  const number = (key: 'flushSeconds' | 'threads' | 'pauseSeconds' | 'maxPieceSeconds' | 'speechThreshold' | 'rewriteTemperature' | 'rewriteWords', min: number, max: number, step: number) =>
    <NumberInput key={s[key]} value={s[key]} min={min} max={max} step={step} onSave={(v) => save({ [key]: v })} />;

  return (
    <section className="page settings">
      <h1>Settings</h1>
      <Profiles state={state} save={save} />

      <h2>Recording</h2>
      <AudioCheck state={state} call={call} />
      <Row label="Record the computer's sound" hint="Needed to hear the other side. Includes music and notifications.">{check('systemSound')}</Row>
      <Row label="Echo cancellation" hint="Keeps the other side out of your microphone track when you use speakers.">{check('echoCancellation')}</Row>
      <Row label="Noise suppression" hint="Can help in noisy rooms, but may remove quiet speech.">{check('noiseSuppression')}</Row>
      <Row label="Start and stop shortcut" hint="Works while another program is in front. Click the field, then press the keys."><Shortcut value={s.shortcut} onSave={(shortcut) => save({ shortcut })} /></Row>
      <Row label="Ask about consent before recording">{check('consentReminder')}</Row>
      <Row label="Save to disk every (seconds)" hint="The most audio a power cut can cost.">{number('flushSeconds', 0.5, 30, 0.5)}</Row>

      <h2>Transcription</h2>
      <Row label="Transcribe when a recording ends">{check('autoTranscribe')}</Row>
      <Row label="Live text on battery" hint="Turn this off to save power. The final transcript is not affected.">{check('liveOnBattery')}</Row>
      <Row label="Hide echoes" hint="Marks lines your microphone picked up from the speakers. They are never deleted."><select value={s.echoRemoval} onChange={(e) => save({ echoRemoval: e.target.value as Settings['echoRemoval'] })}>
        <option value="off">Off</option><option value="low">Only near-exact copies</option><option value="medium">Normal</option><option value="high">Strong</option>
      </select></Row>
      <Row label="Processor threads" hint="More is faster, up to a point, and leaves less for other programs.">{number('threads', 1, 32, 1)}</Row>
      <Row label="Longest piece (seconds)" hint="Shorter gives more exact times. Longer gives the model more context.">{number('maxPieceSeconds', 5, 28, 1)}</Row>
      <Row label="Pause that ends speech (seconds)">{number('pauseSeconds', 0.1, 3, 0.1)}</Row>
      <Row label="Speech threshold" hint="0.05 to 0.95. Lower it if quiet speech is missed.">{number('speechThreshold', 0.05, 0.95, 0.05)}</Row>

      <h2>Speakers</h2>
      <Row label="Tell speakers apart" hint={state.models.some((m) => m.roles.includes('speakers') && m.state === 'ready') ? 'Names the people on the other side Speaker 1, Speaker 2 and so on. You can rename them in the meeting.' : 'Needs the voice model from the Models page.'}>{check('separateSpeakers')}</Row>
      <Row label="Remember voices" hint="Names people you chose automatically in later meetings. A voiceprint can identify a person, so ask them first."><input type="checkbox" checked={s.rememberVoices} onChange={(e) => void call('setRememberVoices', { on: e.target.checked })} /></Row>
      {s.rememberVoices && (state.voices.length ? <ul className="voices" aria-label="Remembered voices">{state.voices.map((v) => <li key={v.id}><span>{v.name}</span><button aria-label={`Forget the voice of ${v.name}`} onClick={() => void call('forgetVoice', { id: v.id })}>Forget</button></li>)}</ul>
        : <p className="hint">No voices yet. Open a meeting, press Speakers, give someone their name, then press Remember voice.</p>)}

      <h2>Rewriting</h2>
      <RewritingSwitch state={state} call={call} />
      {s.rewriting && <>
      <Row label="Model" hint="Download others on the Models page."><select value={s.rewriteModel} onChange={(e) => save({ rewriteModel: e.target.value })}>
        {state.rewriters.map((r) => <option key={r.id} value={r.id}>{r.name}{r.state === 'ready' ? '' : ' (not installed)'}</option>)}
        {!state.rewriters.some((r) => r.id === s.rewriteModel) && <option>{s.rewriteModel}</option>}
      </select></Row>
      <Row label="Rewrite when a transcript is finished" hint="Uses the style of the meeting's profile. Profiles without a style are not rewritten.">{check('autoRewrite')}</Row>
      <Row label="Freedom in wording" hint="0 to 1. Low stays closest to what was said.">{number('rewriteTemperature', 0, 1, 0.1)}</Row>
      <Row label="Words at a time" hint="Fewer is more careful, and slower.">{number('rewriteWords', 100, 1000, 50)}</Row>
      <Row label="Ollama address" hint="Only an address on this computer is accepted."><TextInput key={s.ollamaAddress} label="Ollama address" value={s.ollamaAddress} onSave={(ollamaAddress) => { if (ollamaAddress) save({ ollamaAddress }); }} /></Row>
      <StyleEditor state={state} call={call} />
      </>}

      <h2>Corrections</h2>
      <Corrections value={s.corrections} onSave={(corrections) => save({ corrections })} />

      <h2>Export</h2>
      <Row label="Include times" hint="Subtitles always have times.">{check('exportTimestamps')}</Row>
      <Row label="Include speaker names">{check('exportSpeakers')}</Row>

      <h2>Storage</h2>
      <Row label="Keep audio as" hint="Applies after the final transcript. Opus is about a tenth of the size, and sounds the same for clear speech. Very noisy speech may be transcribed slightly less well if you transcribe it again."><select value={s.audioFormat} onChange={(e) => save({ audioFormat: e.target.value as Settings['audioFormat'] })}>
        <option value="opus">Opus, small</option><option value="wav">WAV, original</option>
      </select></Row>
      <Row label="Delete audio" hint={`Counts from the newest transcript. The audio goes to the ${SYSTEM.bin} and the text is kept.`}><select value={s.deleteAudioDays} onChange={(e) => void call('deleteAudioAfter', { days: Number(e.target.value) })}>
        {[...new Set([0, 7, 30, 90, 180, 365, s.deleteAudioDays])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d ? `After ${d} days` : 'Never'}</option>)}
      </select></Row>
      <Row label="Meetings" hint={s.meetingsFolder}><button aria-label="Change meetings folder" onClick={() => void call('chooseFolder', { setting: 'meetingsFolder' })}>Change…</button></Row>
      <SyncWarning state={state} />
      <Row label="Models" hint={s.modelsFolder}><button aria-label="Change models folder" onClick={() => void call('chooseFolder', { setting: 'modelsFolder' })}>Change…</button></Row>
      <p className="hint">Changing a folder does not move what is already there. All settings are kept in {state.settingsFile}</p>

      <h2>App</h2>
      <Row label="Theme"><select value={s.theme} onChange={(e) => save({ theme: e.target.value as Settings['theme'] })}><option value="system">Same as {SYSTEM.name}</option><option value="light">Light</option><option value="dark">Dark</option></select></Row>
      <Row label="Text size"><select value={s.textSize} onChange={(e) => save({ textSize: Number(e.target.value) })}>{[...new Set([90, 100, 115, 130, 150, s.textSize])].sort((a, b) => a - b).map((t) => <option key={t} value={t}>{t}%</option>)}</select></Row>
      <Row label="Keep running when the window is closed" hint={`An icon ${SYSTEM.tray} shows whether a recording is running.`}>{check('keepInTray')}</Row>
      {state.openAtLogin !== null && <Row label={`Start with ${SYSTEM.name}`} hint={`Opens quietly ${SYSTEM.tray}, so the shortcut always works. It never records by itself.`}><input type="checkbox" checked={state.openAtLogin} onChange={(e) => void call('setOpenAtLogin', { on: e.target.checked })} /></Row>}
      <div className="row"><span>Version {state.version}<small>Problems are logged without any text from your meetings.</small></span><span className="group">
        <button onClick={() => void call('showAbout', { what: 'log' })}>Open log</button>
        <button onClick={() => void call('showAbout', { what: 'licences' })}>Open-source licences</button>
        <button onClick={() => save({ setupDone: false })}>Run setup again</button>
      </span></div>
    </section>
  );
}

export function Microphones({ state: { settings: { microphone } }, call }: { state: AppState; call: Call }) {
  return <select aria-label="Microphone" value={microphone} onChange={(e) => void call('saveSettings', { microphone: e.target.value })}>
    <option value="">System default</option>
    {[...new Set([...useMicrophones(), ...(microphone ? [microphone] : [])])].map((m) => <option key={m}>{m}</option>)}
  </select>;
}

/** A list that is saved as a whole. Changes build on each other at once, without waiting for the saved list to come back. */
function useLatest<T>(saved: T[], onSave: (v: T[]) => void): [T[], (change: (all: T[]) => T[]) => void] {
  const [value, setValue] = useState(saved), latest = useRef(saved), text = JSON.stringify(saved);
  // A state sent before the newest change was saved must not undo it.
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (waiting.current && waiting.current !== text) return;
    waiting.current = null;
    latest.current = saved;
    setValue(saved);
  }, [text]);
  return [value, (change) => { latest.current = change(latest.current); waiting.current = JSON.stringify(latest.current); setValue(latest.current); onSave(latest.current); }];
}

function Profiles({ state, save }: { state: AppState; save(change: Partial<Settings>): void }) {
  const { profile } = state.settings, [profiles, setProfiles] = useLatest(state.settings.profiles, (profiles) => save({ profiles })), languages = [...new Set(state.models.filter((m) => m.roles.includes('final')).flatMap((m) => m.languages))].sort((a, b) => languageName(a).localeCompare(languageName(b)));
  const change = (id: string, part: Partial<Profile>) => setProfiles((all) => all.map((p) => (p.id === id ? { ...p, ...part } : p)));
  const able = (role: 'live' | 'final', language: string) => state.models.filter((m) => m.roles.includes(role) && m.languages.includes(language));
  const missing = (id: string | null, options: { id: string }[]) => id && !options.some((m) => m.id === id) && <option value={id}>{state.models.find((m) => m.id === id)?.name ?? id} (other language)</option>;
  const name = (m: AppState['models'][number]) => `${m.name}${m.state === 'ready' ? '' : ' (not installed)'}`;

  /** The new language needs models that know it. Those of another profile with this language are the best guess. */
  function setLanguage(p: Profile, language: string) {
    const like = profiles.find((o) => o.id !== p.id && o.language === language);
    const pick = (role: 'live' | 'final', now: string | null) => { const all = able(role, language); return (all.find((m) => m.id === like?.[role]) ?? all.find((m) => m.id === now) ?? all.find((m) => m.state === 'ready') ?? all[0])?.id; };
    change(p.id, { language, live: p.live && (pick('live', p.live) ?? null), final: pick('final', p.final) ?? p.final });
  }
  return <>
    <h2>Profiles</h2>
    <p className="hint">Choose one beside the Record button. Each has its own language and models. Use Hindi + English whenever some Hindi is spoken: English models leave the Hindi out or translate it.</p>
    <table className="editor">
      <thead><tr><th>Name</th><th>Spoken language</th><th>Live text</th><th>Final transcript</th>{state.settings.rewriting && <th>Rewrite as</th>}<th><span className="unseen">Remove</span></th></tr></thead>
      <tbody>{profiles.map((p) => { const live = able('live', p.language), final = able('final', p.language); return <tr key={p.id}>
        <td><TextInput label="Profile name" value={p.name} onSave={(n) => { if (n) change(p.id, { name: n }); }} /></td>
        <td><select aria-label="Spoken language" value={p.language} onChange={(e) => setLanguage(p, e.target.value)}>{languages.map((l) => <option key={l} value={l}>{spokenName(l)}</option>)}</select></td>
        <td><select aria-label="Live text" value={p.live ?? ''} onChange={(e) => change(p.id, { live: e.target.value || null })}><option value="">Off</option>{live.map((m) => <option key={m.id} value={m.id}>{name(m)}</option>)}{missing(p.live, live)}</select></td>
        <td><select aria-label="Final transcript" value={p.final} onChange={(e) => change(p.id, { final: e.target.value })}>{final.map((m) => <option key={m.id} value={m.id}>{name(m)}</option>)}{missing(p.final, final)}</select></td>
        {state.settings.rewriting && <td><select aria-label="Rewrite as" value={p.rewrite ?? ''} onChange={(e) => change(p.id, { rewrite: e.target.value || null })}><option value="">Off</option>{state.styles.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}{p.rewrite && !state.styles.some((y) => y.id === p.rewrite) && <option>{p.rewrite}</option>}</select></td>}
        <td><button disabled={profiles.length === 1} aria-label={`Remove ${p.name}`} onClick={() => { setProfiles((all) => all.filter((o) => o.id !== p.id)); }}>✕</button></td>
      </tr>; })}</tbody>
    </table>
    <button className="add" onClick={() => { const from = profiles.find((p) => p.id === profile) ?? profiles[0]!; setProfiles((all) => [...all, { ...from, id: crypto.randomUUID(), name: `${from.name.slice(0, 50)} copy` }]); }}>Add a profile</button>
  </>;
}

function Corrections({ value: saved, onSave }: { value: Correction[]; onSave(v: Correction[]): void }) {
  const [value, setValue] = useLatest(saved, onSave);
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  function add() {
    if (!from.trim()) return;
    setValue((all) => [...all.filter((c) => c.from.toLowerCase() !== from.trim().toLowerCase()), { from: from.trim(), to: to.trim() }]);
    setFrom(''); setTo('');
  }
  return <>
    <p className="hint">Names and terms the models get wrong. Whole words are replaced in every new transcript, in any capitals. Rewriting is told about the right spellings too.</p>
    <table className="editor">
      <thead><tr><th>Heard as</th><th>Should be</th><th><span className="unseen">Remove</span></th></tr></thead>
      <tbody>
        {value.map((c) => <tr key={c.from}><td>{c.from}</td><td>{c.to || <em>removed</em>}</td><td><button aria-label={`Remove ${c.from}`} onClick={() => setValue((all) => all.filter((o) => o.from !== c.from))}>✕</button></td></tr>)}
        <tr>
          <td><input aria-label="Heard as" value={from} maxLength={100} placeholder="cube control" onChange={(e) => setFrom(e.target.value)} /></td>
          <td><input aria-label="Should be" value={to} maxLength={100} placeholder="kubectl" onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></td>
          <td><button onClick={add} disabled={!from.trim()}>Add</button></td>
        </tr>
      </tbody>
    </table>
  </>;
}

const STRUCTURES: Record<Style['structure'], string> = { lines: 'One line for each line', paragraphs: 'Paragraphs', summary: 'Summary with decisions and actions' };
const WRITE: Record<Style['write'], string> = { spoken: 'As spoken', en: 'English', hi: 'Hindi' };

/** Styles are text files. Changes here are saved with the button, because a prompt takes a while to write. */
function StyleEditor({ state, call }: { state: AppState; call: Call }) {
  const [id, setId] = useState('readable'), [draft, setDraft] = useState<Style | null>(null);
  // Shown until the list with the saved style comes back, so a copy made right away has the new prompt.
  const [stored, setStored] = useState<Style | null>(null), all = JSON.stringify(state.styles);
  useEffect(() => setStored(null), [all]);
  const listed = state.styles.find((s) => s.id === id) ?? state.styles[0], saved = listed && stored?.id === id ? { ...listed, ...stored } : listed;
  if (!saved) return null;
  const now = draft ?? saved, change = (part: Partial<Style>) => setDraft({ id: now.id, name: now.name, structure: now.structure, write: now.write, prompt: now.prompt, ...part }), isNew = !state.styles.some((s) => s.id === now.id);
  function copy() {
    const taken = new Set(state.styles.map((s) => s.id)), base = now.id.slice(0, 50);
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    change({ id: `${base}-${n}`, name: `${now.name.slice(0, 50)} ${n}` });
  }
  async function store() { if (draft) { setStored(draft); await call('saveStyle', draft); setId(draft.id); setDraft(null); } }
  return (
    <div className="style-editor">
      <h3>Styles</h3>
      <p className="hint">A style is the instruction the model gets. {'{{segments}}'} becomes the transcript, {'{{vocabulary}}'} your correct spellings and {'{{language}}'} the language rule. The checks for numbers, names and “not” apply to every style.</p>
      <div className="toolbar">
        <label>Style<select value={isNew ? '' : now.id} disabled={!!draft} onChange={(e) => setId(e.target.value)}>{isNew && <option value="">New style</option>}{state.styles.map((s) => <option key={s.id} value={s.id}>{s.name}{s.changed ? ' (changed)' : ''}</option>)}</select></label>
        <label>Name<input value={now.name} maxLength={60} onChange={(e) => change({ name: e.target.value })} /></label>
        <label>Structure<select value={now.structure} onChange={(e) => change({ structure: e.target.value as Style['structure'] })}>{Object.entries(STRUCTURES).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        <label>Write in<select value={now.write} onChange={(e) => change({ write: e.target.value as Style['write'] })}>{Object.entries(WRITE).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
      </div>
      <textarea aria-label="Prompt" value={now.prompt} maxLength={20_000} onChange={(e) => change({ prompt: e.target.value })} />
      <div className="toolbar">
        {draft ? <><button className="primary" disabled={!draft.name.trim() || !draft.prompt.trim()} onClick={() => void store()}>Save style</button><button onClick={() => setDraft(null)}>Discard</button></>
          : <><button onClick={copy}>Copy as a new style</button>{(saved.changed || !saved.builtIn) && <button onClick={() => void call('removeStyle', { id: saved.id })}>{saved.builtIn ? 'Restore the original' : 'Delete style'}</button>}</>}
      </div>
    </div>
  );
}

/** Saves when you leave the field. */
function TextInput({ label, value, onSave }: { label: string; value: string; onSave(v: string): void }) {
  const [text, setText] = useState(value);
  return <input aria-label={label} value={text} maxLength={60} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() !== value) onSave(text.trim()); if (!text.trim()) setText(value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function Shortcut({ value, onSave }: { value: string; onSave(v: string): void }) {
  return <span className="shortcut"><input readOnly aria-label="Shortcut" value={value || 'None'} onKeyDown={(e) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    const key = /^Key([A-Z])$|^Digit(\d)$|^(F\d{1,2})$/.exec(e.code)?.slice(1).find(Boolean);
    // Without a modifier the key could no longer be typed anywhere.
    if (!key || !(e.ctrlKey || e.altKey || e.metaKey || key.startsWith('F'))) return;
    onSave([e.ctrlKey && 'Ctrl', e.metaKey && 'Super', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+'));
  }} /><button onClick={() => onSave('')} disabled={!value}>None</button></span>;
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const content = <><span>{label}{hint && <small>{hint}</small>}</span>{children}</>;
  // A button has its own name, which a label around it would replace.
  return isValidElement(children) && children.type === 'button' ? <div className="row">{content}</div> : <label className="row">{content}</label>;
}

/** Saves when you leave the field, so half-typed numbers are never stored. */
function NumberInput({ value, min, max, step, onSave }: { value: number; min: number; max: number; step: number; onSave(v: number): void }) {
  const [text, setText] = useState(String(value));
  function finish() {
    const typed = Number(text);
    if (!text.trim() || !Number.isFinite(typed)) { setText(String(value)); return; }
    const next = Math.min(max, Math.max(min, step === 1 ? Math.round(typed) : typed));
    setText(String(next));
    if (next !== value) onSave(next);
  }
  return <input type="number" value={text} min={min} max={max} step={step} onChange={(e) => setText(e.target.value)} onBlur={finish} onKeyDown={(e) => { if (e.key === 'Enter') finish(); }} />;
}

function useMicrophones(): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    const read = async () => setNames((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && !['default', 'communications'].includes(d.deviceId) && d.label).map((d) => d.label));
    void read();
    navigator.mediaDevices.addEventListener('devicechange', read);
    return () => navigator.mediaDevices.removeEventListener('devicechange', read);
  }, []);
  return names;
}
