import { useMemo, useState } from 'react';
import type { MeetingDetails } from '../core/api.js';
import type { Transcript } from '../core/meetings.js';
import { clock } from '../core/text.js';
import { mixedTrack } from '../core/voices.js';
import { size, type Call, type Data } from './client.js';
import type { PlayerState } from './player.js';

/** Who speaks in a transcript, in order of first appearance. */
export function speakersOf(transcript: Transcript): { name: string; ms: number; longest: number; own: boolean }[] {
  const all = new Map<string, { name: string; ms: number; longest: number; own: boolean; length: number }>();
  for (const s of transcript.segments) if (!s.echoOf) {
    const p = all.get(s.speaker) ?? { name: s.speaker, ms: 0, longest: s.startMs, own: s.track === 'me', length: 0 }, length = s.endMs - s.startMs;
    p.ms += length;
    if (length > p.length) { p.length = length; p.longest = s.startMs; }
    all.set(s.speaker, p);
  }
  return [...all.values()];
}

export function Speakers({ details, transcript, data: { state }, call, player, busy }: { details: MeetingDetails; transcript: Transcript; data: Data; call: Call; player: PlayerState; busy: boolean }) {
  const speakers = useMemo(() => speakersOf(transcript), [transcript]), [people, setPeople] = useState(0), { meeting } = details;
  const model = state.models.find((m) => m.roles.includes('speakers')), mixed = mixedTrack(meeting.tracks.map((t) => t.id));
  const saved = new Set(state.voices.map((v) => v.name));
  return (
    <section className="speakers" aria-label="Speakers">
      <ul>{speakers.map((s) => <li key={s.name}>
        <Name key={s.name} name={s.name} others={speakers.map((o) => o.name)} disabled={busy} onSave={(to) => void call('renameSpeaker', { id: meeting.id, transcriptId: transcript.id, from: s.name, to })} />
        <small>{clock(s.ms)}{transcript.recognised.includes(s.name) && ' · recognised by voice'}</small>
        {details.hasAudio && <button aria-label={`Listen to ${s.name}`} onClick={() => player.seek(s.longest, true)}>Listen</button>}
        {state.settings.rememberVoices && details.hasAudio && model?.state === 'ready' && !/^(Speaker( \d+)?|Others|Me)$/.test(s.name) && <button disabled={busy} aria-label={`${saved.has(s.name) ? 'Improve the remembered voice of' : 'Remember the voice of'} ${s.name}`} onClick={() => void call('rememberVoice', { id: meeting.id, transcriptId: transcript.id, speaker: s.name })}>{saved.has(s.name) ? 'Remembered · add this meeting' : 'Remember voice'}</button>}
      </li>)}</ul>
      <p className="hint">Give two speakers the same name to join them. To change a single line, use Edit.</p>
      {details.hasAudio && (model?.state === 'ready' ? <div className="group">
        <label>People {mixed === 'others' && meeting.tracks.some((t) => t.id === 'me') ? 'on the other side' : 'in the recording'} <select value={people} onChange={(e) => setPeople(Number(e.target.value))}><option value={0}>Find out</option>{Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
        <button disabled={busy} onClick={() => void call('findSpeakers', { id: meeting.id, people: people || null })}>Tell speakers apart again</button>
        <span className="hint">Makes a new version. Names are given again.</span>
      </div> : model && <div className="group"><button disabled={!!model.progress} onClick={() => void call('installModel', { id: model.id })}>{model.progress ? 'Downloading…' : `Download the voice model (${size(model.bytes)})`}</button><span className="hint">Needed to tell people on the other side apart.</span></div>)}
    </section>
  );
}

function Name({ name, others, disabled, onSave }: { name: string; others: string[]; disabled: boolean; onSave(to: string): void }) {
  const [text, setText] = useState(name), to = text.trim();
  const save = () => { if (to && to !== name) onSave(to); else setText(name); };
  return <>
    <input aria-label={`Name of ${name}`} value={text} maxLength={60} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(name); }} />
    {to !== name && others.includes(to) && <small role="status">Joins with {to}</small>}
  </>;
}
