import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TrackId } from '../core/meetings.js';
import { clock } from '../core/text.js';
import { useLevel, useLive, type Call } from './client.js';

const SILENT_MS = 60_000;
const SILENT_TEXT: Record<TrackId, string> = {
  me: 'Nothing from your microphone for a minute. Check that it is not muted.',
  others: 'No computer sound for a minute. That is normal if nobody is speaking.',
};
const NAMES: Record<TrackId, string> = { me: 'Me', others: 'Others' };

export function RecordingPage({ id, title, live, call, onStop }: { id: string; title: string; live: boolean; call: Call; onStop(id: string): void }) {
  const level = useLevel();
  const [stopping, setStopping] = useState(false);

  async function stop() {
    setStopping(true);
    await call('stopRecording', undefined);
    onStop(id);
  }

  return (
    <section className="recording-page">
      <header>
        <h1>{title}</h1>
        <div className="controls"><p className="timer">{clock(level?.durationMs ?? 0)}</p><button className="primary stop" disabled={stopping} onClick={() => void stop()}>{stopping ? 'Saving…' : 'Stop recording'}</button></div>
        <div className="levels">{(['me', 'others'] as const).map((track) => {
          const peak = level?.peak[track];
          if (level && peak === undefined) return null;
          return <div key={track} className="level">
            <Meter label={NAMES[track]} peak={peak} />
            {(level?.silentMs[track] ?? 0) >= SILENT_MS && <p>{SILENT_TEXT[track]}</p>}
          </div>;
        })}</div>
        <p className="hint">The audio is saved as you go. If the app or computer stops, what was recorded is kept.</p>
      </header>
      {live && <LiveLines />}
    </section>
  );
}

/** Loudness is heard logarithmically, so this shows -60 dB to 0 dB. */
export const Meter = ({ label, peak }: { label: string; peak: number | undefined }) =>
  <label>{label}<meter min={0} max={1} value={peak ? Math.max(0, 1 + Math.log10(peak) / 3) : 0} /></label>;

function LiveLines() {
  const live = useLive(), list = useRef<HTMLOListElement>(null), follow = useRef(true);
  // Stays at the newest line unless you scroll up to read something.
  useEffect(() => {
    const box = list.current?.closest('main');
    const scrolled = () => { follow.current = box!.scrollHeight - box!.scrollTop - box!.clientHeight < 80; };
    box?.addEventListener('scroll', scrolled);
    return () => box?.removeEventListener('scroll', scrolled);
  }, [!live]);
  useLayoutEffect(() => { const box = list.current?.closest('main'); if (box && follow.current) box.scrollTop = box.scrollHeight; }, [live]);
  if (!live) return <p className="hint waiting">Live text appears here when someone speaks.</p>;

  const open = Object.entries(live.open) as [TrackId, { startMs: number; text: string }][];
  return <>
    {live.problem && <p className="notice warning">{live.problem}</p>}
    {!live.lines.length && !open.length && !live.problem && <p className="hint waiting">Live text appears here when someone speaks.</p>}
    <ol className="transcript live" ref={list}>
      {live.lines.map((l) => <li key={`${l.track}${l.startMs}`} className={l.track}><time>{clock(l.startMs)}</time><b>{NAMES[l.track]}</b><p>{l.text}</p></li>)}
      {open.sort((a, b) => a[1].startMs - b[1].startMs).map(([track, o]) => <li key={track} className={`${track} open`}><time>{clock(o.startMs)}</time><b>{NAMES[track]}</b><p>{o.text}</p></li>)}
    </ol>
    {live.skipped.length > 0 && <p className="hint waiting">Live text fell behind and skipped {clock(live.skipped.reduce((sum, s) => sum + s.endMs - s.startMs, 0))}. The recording and the final transcript are complete.</p>}
  </>;
}
