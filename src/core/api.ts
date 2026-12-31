import type { InstallProgress, ModelState } from './download.js';
import type { ExportFormat } from './export.js';
import type { LiveSnapshot } from './live.js';
import type { DamagedMeeting, Meeting, Rewrite, TrackId, Transcript } from './meetings.js';
import type { SearchResult } from './search.js';
import type { RewriterState } from './ollama.js';
import type { Settings } from './settings.js';
import type { Style, StyleInfo } from './styles.js';

export interface Notice { id: number; level: 'info' | 'warning' | 'error'; text: string }
/** shrink: the audio is being converted to a smaller format. modelId is null for it. */
export interface JobState { kind: 'transcribe' | 'shrink' | 'rewrite' | 'speakers' | 'voiceprint'; meetingId: string; modelId: string | null; state: 'waiting' | 'running'; done: number; total: number; /** Finding out who speaks when, before the transcription itself. */ listening?: boolean }
export interface ModelInfo {
  id: string; name: string; roles: ('live' | 'final' | 'speakers')[]; languages: string[]; licence: { spdx: string; url: string }; bytes: number; state: ModelState;
  progress: InstallProgress | null;
}
export interface RewriterInfo { id: string; name: string; licence: { spdx: string; url: string }; bytes: number; state: RewriterState; progress: InstallProgress | null }
export interface AppState {
  settings: Settings;
  settingsFile: string;
  recording: { meetingId: string; title: string; live: boolean } | null;
  importing: { name: string; share: number } | null;
  jobs: JobState[];
  models: ModelInfo[];
  rewriters: RewriterInfo[];
  /** Why rewriting is not possible now, or null. */
  ollamaProblem: string | null;
  styles: StyleInfo[];
  modelProblems: string[];
  /** OneDrive uploads the meetings folder. */
  meetingsSynced: boolean;
  /** Remembered voices. */
  voices: { id: string; name: string; savedAt: string }[];
  audioTest: boolean;
  /** Starts when you sign in to the computer. Null when that is not possible, because the app is not installed. */
  openAtLogin: boolean | null;
  version: string;
  notices: Notice[];
}
export interface MeetingDetails { meeting: Meeting; transcripts: Transcript[]; rewrites: Rewrite[]; folder: string; hasAudio: boolean; /** When the audio will be deleted, if a rule says so. */ audioUntil: string | null }
export interface LevelEvent { durationMs: number; peak: Partial<Record<TrackId, number>>; silentMs: Partial<Record<TrackId, number>> }

/** Everything the window may ask for: input and result of each command. */
export interface Commands {
  state: [undefined, AppState];
  meetings: [undefined, { meetings: Meeting[]; damaged: DamagedMeeting[] }];
  meeting: [{ id: string }, MeetingDetails];
  startRecording: [{ title: string }, { id: string }];
  stopRecording: [undefined, undefined];
  /** A language other than the meeting's changes the meeting, for one recorded with the wrong profile. */
  transcribe: [{ id: string; modelId: string; language: string }, undefined];
  /** Makes a rewritten version of the transcript that is shown. */
  rewrite: [{ id: string; styleId: string; modelId: string }, undefined];
  /** Shows a rewrite, or the transcript when null. */
  chooseRewrite: [{ id: string; rewriteId: string | null }, undefined];
  /** Marks a rewritten passage as checked, and replaces its text if one is given. */
  reviewRewrite: [{ id: string; rewriteId: string; blockId: string; checked: boolean; text?: string | undefined }, undefined];
  saveStyle: [Style, undefined];
  /** Deletes your own style, or brings a built-in one back to how it came. */
  removeStyle: [{ id: string }, boolean];
  /** Looks again whether Ollama is running and which models it has. */
  checkOllama: [undefined, undefined];
  cancelTranscription: [{ id: string }, undefined];
  /** The live text so far, or null when there is none. */
  live: [undefined, LiveSnapshot | null];
  search: [{ query: string }, SearchResult[]];
  importAudio: [undefined, { id: string } | null];
  cancelImport: [undefined, undefined];
  /** Saves changed lines as a new version. An empty line is removed. */
  saveEdits: [{ id: string; transcriptId: string; edits: { segmentId: string; text?: string | undefined; speaker?: string | undefined }[] }, undefined];
  /** Finds out again who says each line, as a new version. people: how many there are, or null to find out. */
  findSpeakers: [{ id: string; people: number | null }, undefined];
  /** Changes a name in this version and in the texts written from it. A name that exists joins the two speakers. */
  renameSpeaker: [{ id: string; transcriptId: string; from: string; to: string }, undefined];
  /** Saves what this speaker sounds like, under this name. */
  rememberVoice: [{ id: string; transcriptId: string; speaker: string }, undefined];
  forgetVoice: [{ id: string }, undefined];
  /** Asks first, both to start and before deleting what was saved. False if you decided against it. */
  setRememberVoices: [{ on: boolean }, boolean];
  chooseTranscript: [{ id: string; transcriptId: string }, undefined];
  keepAudio: [{ id: string; keep: boolean }, undefined];
  rename: [{ id: string; title: string }, undefined];
  remove: [{ id: string }, boolean];
  /** Exports what is shown: the rewrite if one is chosen, otherwise the transcript. */
  export: [{ id: string; format: ExportFormat }, { file: string }];
  openFolder: [{ id: string }, undefined];
  showExport: [{ id: string; file: string }, undefined];
  saveSettings: [Partial<Settings>, undefined];
  /** Asks first if audio would be deleted now. False if you decided against it. */
  deleteAudioAfter: [{ days: number }, boolean];
  setOpenAtLogin: [{ on: boolean }, undefined];
  /** Sends levels without recording anything. */
  startAudioTest: [undefined, undefined];
  stopAudioTest: [undefined, undefined];
  openSystemSettings: [{ page: 'microphone' | 'sound' }, undefined];
  /** Opens a file about the app itself. */
  showAbout: [{ what: 'licences' | 'log' }, undefined];
  chooseFolder: [{ setting: 'meetingsFolder' | 'modelsFolder' }, undefined];
  installModel: [{ id: string }, undefined];
  cancelInstall: [{ id: string }, undefined];
  removeModel: [{ id: string }, boolean];
  dismissNotice: [{ id: number }, undefined];
}

/** changed: ask for the state again, and for the meetings too if they changed. */
export type AppEvent = { type: 'changed'; meetings: boolean } | { type: 'live'; live: LiveSnapshot } | { type: 'askToRecord' } | { type: 'level'; level: LevelEvent };

export interface Bridge {
  call<K extends keyof Commands>(name: K, input: Commands[K][0]): Promise<Commands[K][1]>;
  onEvent(listener: (event: AppEvent) => void): () => void;
}
