import { useCallback, useEffect, useState } from 'react';
import type { AppEvent, AppState, Bridge, Commands, LevelEvent } from '../core/api.js';
import type { LiveSnapshot } from '../core/live.js';

const mac = navigator.platform.startsWith('Mac');
/** What this computer calls things. */
export const SYSTEM = mac ? { name: 'macOS', bin: 'Trash', tray: 'in the menu bar' } : { name: 'Windows', bin: 'Recycle Bin', tray: 'near the clock' };

const bridge = (window as unknown as { app: Bridge }).app;

/** Runs a command. Failures appear as a message at the top of the window. */
export type Call = <K extends keyof Commands>(name: K, input: Commands[K][0]) => Promise<Commands[K][1] | undefined>;

/** revision grows whenever the meetings on disk may have changed. */
export interface Data { state: AppState; list: Commands['meetings'][1]; revision: number }

export function useApp(): { data: Data | null; error: string | null; clearError(): void; call: Call } {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method 'command': (\w*Error: )?/, ''));

  const refresh = useCallback(async (meetings: boolean) => {
    try {
      const [state, list] = await Promise.all([bridge.call('state', undefined), meetings ? bridge.call('meetings', undefined) : null]);
      setData((d) => (list ? { state, list, revision: (d?.revision ?? 0) + 1 } : d && { ...d, state }));
    } catch (e) { fail(e); }
  }, []);

  useEffect(() => {
    void refresh(true);
    return bridge.onEvent((e) => { if (e.type === 'changed') void refresh(e.meetings); });
  }, [refresh]);

  const call = useCallback<Call>(async (name, input) => {
    try {
      setError(null);
      return await bridge.call(name, input);
    } catch (e) { fail(e); return undefined; }
  }, []);
  return { data, error, clearError: () => setError(null), call };
}

export function useLevel(): LevelEvent | null {
  const [level, setLevel] = useState<LevelEvent | null>(null);
  useEffect(() => bridge.onEvent((e) => { if (e.type === 'level') setLevel(e.level); }), []);
  return level;
}

export function useLive(): LiveSnapshot | null {
  const [live, setLive] = useState<LiveSnapshot | null>(null);
  useEffect(() => {
    void bridge.call('live', undefined).then((l) => setLive((now) => now ?? l));
    return bridge.onEvent((e) => { if (e.type === 'live') setLive(e.live); });
  }, []);
  return live;
}

export function useEvent(type: AppEvent['type'], run: () => void): void {
  useEffect(() => bridge.onEvent((e) => { if (e.type === type) run(); }));
}

const names = new Intl.DisplayNames(undefined, { type: 'language' });
export const languageName = (code: string) => { try { return names.of(code) ?? code; } catch { return code; } };

/** The Hindi models also understand English words and sentences between the Hindi. */
export const spokenName = (code: string) => (code === 'hi' ? 'Hindi, or Hindi + English' : languageName(code));

export const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

export function dayLabel(iso: string): string {
  const day = new Date(iso), today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(day.toDateString()).getTime()) / 86400000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(day.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
