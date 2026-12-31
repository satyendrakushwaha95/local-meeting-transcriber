import { useEffect, useRef, useState } from 'react';
import type { Meeting } from '../core/meetings.js';

interface Part { offsetMs: number; files: string[] }

/** Tracks started together stay together; this only corrects a slow start of one of them. */
const DRIFT_S = 0.08;

/** Plays all tracks of a meeting as one, part after part. Times are meeting times. */
class MeetingPlayer {
  private readonly audios: HTMLAudioElement[];
  private readonly parts: Part[];
  private part = -1;
  private timer = 0;
  playing = false;

  constructor(private readonly meeting: Meeting, private readonly onChange: () => void, private readonly onError: () => void) {
    this.parts = meeting.tracks[0]!.parts.map(({ offsetMs }, i) => ({ offsetMs, files: meeting.tracks.map((t) => t.parts[i]!.file) }));
    this.audios = meeting.tracks.map(() => new Audio());
    this.audios[0]!.addEventListener('ended', () => this.next());
    for (const a of this.audios) a.addEventListener('error', () => { if (a.src) { this.pause(); this.onError(); } });
    this.seek(0);
  }

  get timeMs(): number { return this.part < 0 ? 0 : Math.min(this.meeting.durationMs, this.parts[this.part]!.offsetMs + this.audios[0]!.currentTime * 1000); }

  seek(ms: number): void {
    const at = Math.max(0, this.parts.findLastIndex((p) => p.offsetMs <= ms));
    this.open(at);
    for (const a of this.audios) a.currentTime = Math.max(0, (ms - this.parts[at]!.offsetMs) / 1000);
    if (this.playing) this.start();
    this.onChange();
  }

  private open(index: number): void {
    if (index === this.part) return;
    this.part = index;
    const { files } = this.parts[index]!;
    this.audios.forEach((a, i) => {
      const { playbackRate } = a;
      a.src = `audio://meeting/${this.meeting.id}/${files[i]!.replace('audio/', '')}`;
      a.defaultPlaybackRate = a.playbackRate = playbackRate;
    });
  }

  private next(): void {
    if (this.part + 1 >= this.parts.length) { this.pause(); return; }
    this.seek(this.parts[this.part + 1]!.offsetMs); // times without audio are skipped
  }

  play(): void {
    if (this.timeMs >= this.meeting.durationMs - 200) this.seek(0);
    this.playing = true;
    this.start();
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      const [first, ...rest] = this.audios;
      for (const a of rest) if (Math.abs(a.currentTime - first!.currentTime) > DRIFT_S && !first!.seeking && !a.seeking) a.currentTime = first!.currentTime;
      this.onChange();
    }, 100);
    this.onChange();
  }

  private start(): void { for (const a of this.audios) a.play().catch(() => undefined); } // stopped again before it began

  pause(): void {
    this.playing = false;
    clearInterval(this.timer);
    for (const a of this.audios) a.pause();
    this.onChange();
  }

  set rate(value: number) { for (const a of this.audios) a.defaultPlaybackRate = a.playbackRate = value; }

  /** Also closes the files, so they can be deleted or replaced. */
  close(): void {
    clearInterval(this.timer);
    this.playing = false;
    for (const a of this.audios) { a.pause(); a.removeAttribute('src'); a.load(); }
  }
}

export interface PlayerState { playing: boolean; timeMs: number; rate: number; failed: boolean; toggle(): void; seek(ms: number, play?: boolean): void; setRate(rate: number): void }

export function usePlayer(meeting: Meeting | undefined): PlayerState {
  const player = useRef<MeetingPlayer | null>(null);
  const [, redraw] = useState(0);
  const [rate, setRate] = useState(1);
  const [failed, setFailed] = useState(false);
  const files = meeting?.tracks.flatMap((t) => t.parts.map((p) => p.file)).join() ?? '';

  // The files change once, when the audio is made smaller. Playback then continues from the same time.
  useEffect(() => {
    if (!meeting || !files) return;
    const before = player.current, at = before?.timeMs ?? 0, playing = before?.playing;
    before?.close();
    setFailed(false);
    const next = player.current = new MeetingPlayer(meeting, () => redraw((n) => n + 1), () => setFailed(true));
    next.rate = rate;
    if (at) next.seek(at);
    if (playing) next.play();
  }, [meeting?.id, files]);
  useEffect(() => () => { player.current?.close(); player.current = null; }, []);

  return {
    playing: player.current?.playing ?? false, timeMs: player.current?.timeMs ?? 0, rate, failed,
    toggle: () => (player.current?.playing ? player.current.pause() : player.current?.play()),
    seek: (ms, play) => { player.current?.seek(ms); if (play && !player.current?.playing) player.current?.play(); },
    setRate: (r) => { setRate(r); if (player.current) player.current.rate = r; },
  };
}
