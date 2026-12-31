import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, powerMonitor, safeStorage, screen, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { AppEvent, AppState, Commands, Notice } from '../core/api.js';
import { licencesSchema, loadCatalogue } from '../core/catalogue.js';
import { exportRewrite, exportTranscript } from '../core/export.js';
import { message, writeFileSafely } from '../core/files.js';
import { inOneDrive, isInside } from '../core/folders.js';
import { logTo } from '../core/log.js';
import { localIso, MeetingStore } from '../core/meetings.js';
import { audioFiles, audioUntil, due, hasAudio } from '../core/retention.js';
import { SearchIndex } from '../core/search.js';
import { localAddress } from '../core/ollama.js';
import { styleSchema, Styles } from '../core/styles.js';
import { activeProfile, loadSettings, saveSettings, settingsSchema, type Settings } from '../core/settings.js';
import { AudioTest } from './capture.js';
import { importAudio, removeUnfinishedImports } from './import.js';
import { Jobs } from './jobs.js';
import { Models } from './models.js';
import { closePlayback, registerPlayback, servePlayback } from './playback.js';
import { Recording } from './recording.js';
import { Rewriters } from './rewriters.js';
import { TrayIcon } from './tray.js';
import { Voices } from './voices.js';

const root = app.getAppPath();
const page = path.join(root, 'dist/web/ui/index.html');
/** The same name as in build/installer.nsh, which removes it when the app is uninstalled. */
const LOGIN = { name: 'Meeting Transcriber', args: ['--hidden'] };
const MAC = process.platform === 'darwin', BIN = MAC ? 'Trash' : 'Recycle Bin';
const CHECK_AUDIO_MS = 6 * 3_600_000;

if (app.isPackaged) {
  logTo(path.join(app.getPath('userData'), 'logs/app.log'));
  process.on('uncaughtExceptionMonitor', (e) => console.error(e));
  // On a Mac, copy, paste and closing the window with the keyboard only work through the menu.
  const name = 'Meeting Transcriber', line = { type: 'separator' } as const; // the roles alone would show the name of the package
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([
    { label: name, submenu: [{ role: 'about', label: `About ${name}` }, line, { role: 'services' }, line, { role: 'hide', label: `Hide ${name}` }, { role: 'hideOthers' }, { role: 'unhide' }, line, { role: 'quit', label: `Quit ${name}` }] },
    { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'windowMenu' },
  ]) : null);
}
// The name Windows uses to group the window, its shortcut and its messages.
app.setAppUserModelId('app.meeting-transcriber');

// Problems in any window reach the terminal instead of disappearing.
app.on('web-contents-created', (_e, contents) => {
  contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    if (level === 'error' || level === 'warning') console.error(`[${path.basename(sourceId)}:${lineNumber}] ${message}`);
  });
  contents.on('preload-error', (_event, file, error) => console.error(`[preload ${file}]`, error));
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url); // licence links open in the normal browser
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e) => e.preventDefault());
});

registerPlayback();
if (app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit(); // two copies would both try to repair and transcribe the same meetings

function start(): void {
  const settingsFile = path.join(app.getPath('userData'), 'settings.json');
  const loaded = loadSettings(settingsFile);
  let settings = loaded.settings;
  let window: BrowserWindow | undefined, recording: Recording | undefined, starting = false, stopOnceStarted = false, quitting = false, noticeId = 0;
  let importing: { name: string; share: number; abort: AbortController } | undefined;
  const notices: Notice[] = [];

  const effective = (): Settings => ({
    ...settings,
    meetingsFolder: settings.meetingsFolder || path.join(inOneDrive(app.getPath('documents')) ? app.getPath('home') : app.getPath('documents'), 'Meetings'),
    modelsFolder: settings.modelsFolder || path.join(app.isPackaged ? app.getPath('userData') : root, 'models'),
  });
  const approved = () => [...licencesSchema.parse(JSON.parse(fs.readFileSync(path.join(root, 'config/licences.json'), 'utf8'))).approved, ...settings.extraLicences];
  const readCatalogue = () => loadCatalogue(path.join(root, 'config/models.json'), path.join(app.getPath('userData'), 'models.user.json'), approved());
  let catalogue = readCatalogue();
  let store = new MeetingStore(effective().meetingsFolder);

  const send = (event: AppEvent) => { if (window && !window.isDestroyed()) window.webContents.send('event', event); };
  let index: SearchIndex | undefined, indexCurrent = false, tray: TrayIcon | undefined;
  let pending: NodeJS.Timeout | undefined, meetingsChanged = false;
  /** Progress arrives often, so only real changes make the window read the meetings again. */
  const changed = (meetings = true) => {
    meetingsChanged ||= meetings;
    indexCurrent &&= !meetings;
    tray?.show(!!recording);
    pending ??= setTimeout(() => { send({ type: 'changed', meetings: meetingsChanged }); pending = undefined; meetingsChanged = false; }, 100);
  };
  const notice = (level: Notice['level'], text: string) => {
    if (notices.at(-1)?.text !== text) notices.push({ id: ++noticeId, level, text });
    notices.splice(0, notices.length - 20);
    changed();
  };

  const models = new Models(() => ({ catalogue, dir: effective().modelsFolder, approved: approved() }), () => changed(false));
  const rewriters = new Rewriters(() => ({ on: settings.rewriting, catalogue, address: settings.ollamaAddress }), () => changed(false));
  const voices = new Voices(path.join(app.getPath('userData'), 'voices.json'), safeStorage);
  const styles = new Styles(path.join(root, 'config/prompts'), path.join(app.getPath('userData'), 'prompts'));
  const jobs = new Jobs(() => ({
    store, settings: effective(), modelsDir: effective().modelsFolder, model: (id) => models.find(id), speakerModel: () => models.forSpeakers(), voices,
    rewriter: (id) => rewriters.find(id), style: (id) => styles.list().styles.find((s) => s.id === id), ollama: () => rewriters.ollama,
  }), changed, (text) => { notice('error', text); void rewriters.refresh(); });

  let audioTest: AudioTest | undefined, deleting = false;
  /** Moves audio that is old enough to the Recycle Bin. */
  async function deleteOldAudio(): Promise<void> {
    if (deleting) return;
    deleting = true;
    const from = store, days = settings.deleteAudioDays;
    let done = 0;
    try {
      for (const m of due(from, days)) {
        if (jobs.has(m.id)) continue;
        await closePlayback(m.id);
        for (const file of audioFiles(m, from.folder(m.id))) if (fs.existsSync(file)) await shell.trashItem(file);
        from.update(m.id, { audioRemovedAt: localIso() });
        done++;
      }
    } catch (e) { notice('error', `Old audio could not be deleted: ${message(e)}`); }
    deleting = false;
    if (done) notice('info', `The audio of ${done === 1 ? '1 meeting' : `${done} meetings`} was moved to the ${BIN}, because the last transcript is more than ${days} days old. The text is kept.`);
  }

  function afterRecording(meetingId: string): void {
    recording = undefined;
    changed();
    if (!settings.autoTranscribe) return;
    try {
      const meeting = store.get(meetingId);
      if (meeting.status !== 'recorded') return;
      const model = models.forLanguage(settings.profiles.find((p) => p.id === meeting.profile)?.final ?? '', meeting.language);
      if (model) jobs.add(meetingId, model.id);
      else notice('warning', `The recording is saved. To transcribe it, download a model for ${new Intl.DisplayNames('en', { type: 'language' }).of(meeting.language)} on the Models page.`);
    } catch (e) { notice('error', message(e)); }
  }

  async function startRecording(title: string): Promise<{ id: string }> {
    if (recording || starting) throw new Error('A recording is already running');
    starting = true;
    stopOnceStarted = false;
    audioTest?.stop();
    try {
      const profile = activeProfile(settings), onBattery = powerMonitor.isOnBatteryPower();
      const live = profile.live && (settings.liveOnBattery || !onBattery) ? models.forLive(profile.live, profile.language) : null;
      if (live && 'problem' in live) notice('info', live.problem);
      let liveTimer: NodeJS.Timeout | undefined;
      const current = await Recording.start(store, effective(), { title: title || 'Meeting', profile, live: live && 'model' in live ? { ...live, lowPower: onBattery } : null }, {
        level: (level) => send({ type: 'level', level }), notice, ended: afterRecording,
        live: () => { liveTimer ??= setTimeout(() => { liveTimer = undefined; if (recording?.live) send({ type: 'live', live: recording.live.snapshot }); }, 150); },
      });
      recording = current;
    } finally { starting = false; }
    changed();
    const { meetingId } = recording;
    if (stopOnceStarted) stopAndTell();
    return { id: meetingId };
  }

  function stopAndTell(): void { void stopRecording().then(() => tray?.tell('Recording stopped and saved')).catch((e: unknown) => notice('error', message(e))); }

  /** From the shortcut or the tray, possibly while another program is in front. */
  function toggleRecording(): void {
    if (recording) { stopAndTell(); return; }
    // Audio devices can take several seconds to start. Ignoring this press would leave a recording running unnoticed.
    if (starting) { stopOnceStarted = true; return; }
    if (settings.consentReminder) { showWindow(); send({ type: 'askToRecord' }); return; }
    void startRecording('').then(() => tray?.tell('Recording started')).catch((e: unknown) => { notice('error', message(e)); showWindow(); });
  }

  function showWindow(): void { window?.show(); if (window?.isMinimized()) window.restore(); window?.focus(); }

  /** Everything that ends the app comes through here, so a recording is never cut off without asking. */
  function quit(): void {
    if (recording) {
      showWindow();
      const choice = dialog.showMessageBoxSync(window!, { type: 'warning', buttons: ['Keep recording', 'Stop, save and quit'], defaultId: 0, cancelId: 0, message: 'A recording is running.' });
      if (choice === 1) void stopRecording().catch((e: unknown) => notice('error', message(e))).finally(() => { if (!recording) { quitting = true; app.quit(); } });
      return;
    }
    quitting = true;
    app.quit();
  }

  let shortcut = '';
  function useShortcut(): void {
    if (settings.shortcut === shortcut) return;
    if (shortcut) globalShortcut.unregister(shortcut);
    shortcut = settings.shortcut;
    if (!shortcut) return;
    let works = false;
    try { works = globalShortcut.register(shortcut, toggleRecording); } catch { /* not a valid combination */ }
    if (!works) { notice('warning', `The shortcut ${shortcut} cannot be used, probably because another program has it. Choose another in Settings.`); shortcut = ''; }
  }

  async function stopRecording(): Promise<void> {
    const current = recording;
    if (!current) return;
    await current.stop();
    afterRecording(current.meetingId);
  }

  const speakerName = z.string().trim().min(1).max(60);
  const id = z.uuid(), modelId = z.string().max(100);
  /** The only things the window can do. Each input is checked before use. */
  const commands: { [K in keyof Commands]: { input: z.ZodType<Commands[K][0]>; run(input: Commands[K][0]): Commands[K][1] | Promise<Commands[K][1]> } } = {
    state: { input: z.undefined(), run: (): AppState => { const { styles: all, problems } = styles.list(); return {
      settings: effective(), settingsFile, recording: recording ? { meetingId: recording.meetingId, title: recording.title, live: !!recording.live } : null,
      importing: importing ? { name: importing.name, share: importing.share } : null,
      jobs: jobs.states, models: models.list(), modelProblems: [...catalogue.problems, ...problems], notices,
      meetingsSynced: inOneDrive(store.root), audioTest: !!audioTest, openAtLogin: app.isPackaged ? app.getLoginItemSettings(LOGIN).openAtLogin : null, version: app.getVersion(),
      voices: voices.list(), rewriters: rewriters.list(), ollamaProblem: rewriters.problem, styles: all,
    }; } },
    meetings: { input: z.undefined(), run: () => store.list() },
    meeting: { input: z.object({ id }), run: ({ id }) => {
      const meeting = store.get(id), folder = store.folder(id);
      return { meeting, transcripts: store.transcripts(id), rewrites: store.rewrites(id), folder, hasAudio: hasAudio(meeting, folder), audioUntil: audioUntil(store, meeting, settings.deleteAudioDays)?.toISOString() ?? null };
    } },
    startRecording: { input: z.object({ title: z.string().trim().max(200) }), run: ({ title }) => startRecording(title) },
    live: { input: z.undefined(), run: () => recording?.live?.snapshot ?? null },
    search: { input: z.object({ query: z.string().max(200) }), run: async ({ query }) => {
      index ??= new SearchIndex(path.join(app.getPath('userData'), 'search.db'));
      if (!indexCurrent) { indexCurrent = true; try { await index.sync(store); } catch (e) { indexCurrent = false; throw e; } }
      return index.search(query);
    } },
    importAudio: { input: z.undefined(), run: async () => {
      if (importing) throw new Error('Another file is being imported');
      const { filePaths: [file] } = await dialog.showOpenDialog(window!, { properties: ['openFile'], filters: [
        { name: 'Audio and video', extensions: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'oga', 'flac', 'mp4', 'mov', 'webm', 'mkv'] }, { name: 'All files', extensions: ['*'] },
      ] });
      if (!file) return null;
      const current = importing = { name: path.basename(file), share: 0, abort: new AbortController() };
      changed();
      try {
        const meeting = await importAudio(store, file, activeProfile(settings), { signal: current.abort.signal, onProgress: (share) => { current.share = share; changed(false); } });
        afterRecording(meeting.id);
        return { id: meeting.id };
      } catch (e) {
        if (current.abort.signal.aborted) return null;
        throw new Error(`"${current.name}" could not be imported: ${message(e)}`);
      } finally { importing = undefined; changed(); }
    } },
    cancelImport: { input: z.undefined(), run: () => { importing?.abort.abort(); return undefined; } },
    saveEdits: { input: z.object({ id, transcriptId: z.string(), edits: z.array(z.object({ segmentId: z.string(), text: z.string().max(20_000).optional(), speaker: speakerName.optional() })).min(1).max(20_000) }), run: ({ id, transcriptId, edits }) => {
      if (jobs.has(id) && store.get(id).status === 'transcribing') throw new Error('Wait until the transcription has finished');
      const from = store.transcript(id, transcriptId);
      if (!from) throw new Error('That version no longer exists');
      const texts = new Map(edits.flatMap((e) => (e.text === undefined ? [] : [[e.segmentId, e.text.trim().replace(/\s+/g, ' ')]]))), names = new Map(edits.flatMap((e) => (e.speaker ? [[e.segmentId, e.speaker]] : [])));
      const saved = store.addTranscript(id, {
        kind: 'edited', basedOn: from.id, model: from.model, settings: from.settings, recognised: from.recognised,
        segments: from.segments.map((s) => (names.has(s.id) ? { ...s, speaker: names.get(s.id)! } : s)).map((s) => (texts.has(s.id) ? { ...s, text: texts.get(s.id)!, flags: [] } : s)).filter((s) => s.text),
      });
      store.update(id, { activeTranscript: saved.id, activeRewrite: null, status: 'ready', error: null });
      changed();
      return undefined;
    } },
    findSpeakers: { input: z.object({ id, people: z.number().int().min(1).max(20).nullable() }), run: ({ id, people }) => {
      if (!hasAudio(store.get(id), store.folder(id))) throw new Error('The audio of this meeting is no longer there');
      jobs.addVoices(id, { people });
      return undefined;
    } },
    renameSpeaker: { input: z.object({ id, transcriptId: z.string(), from: z.string(), to: speakerName }), run: ({ id, transcriptId, from, to }) => {
      if (jobs.has(id)) throw new Error('This meeting is still being worked on. Wait until that has finished');
      if (from !== to) store.renameSpeaker(id, transcriptId, from, to);
      changed();
      return undefined;
    } },
    rememberVoice: { input: z.object({ id, transcriptId: z.string(), speaker: speakerName }), run: ({ id, transcriptId, speaker }) => {
      if (!settings.rememberVoices) throw new Error('Turn on "Remember voices" in Settings first');
      if (store.get(id).activeTranscript !== transcriptId) throw new Error('Show that version first');
      if (!hasAudio(store.get(id), store.folder(id))) throw new Error('The audio of this meeting is no longer there');
      jobs.addVoices(id, { speaker });
      return undefined;
    } },
    forgetVoice: { input: z.object({ id }), run: ({ id }) => { voices.forget(id); changed(false); return undefined; } },
    setRememberVoices: { input: z.object({ on: z.boolean() }), run: async ({ on }) => {
      const saved = voices.list().length;
      if (on || saved) {
        const { response } = await dialog.showMessageBox(window!, {
          type: 'question', buttons: [on ? 'Turn on' : 'Turn off and delete', 'Cancel'], defaultId: 1, cancelId: 1, message: on ? 'Remember voices?' : `Delete ${saved === 1 ? '1 remembered voice' : `${saved} remembered voices`}?`,
          detail: on ? 'You choose whose voice is saved. A voiceprint can identify a person, and in many places you need their permission first. It is encrypted and stays on this computer.' : 'People are no longer named by their voice. Names in your transcripts stay.',
        });
        if (response !== 0) return false;
      }
      if (!on) voices.clear();
      apply({ rememberVoices: on });
      return true;
    } },
    stopRecording: { input: z.undefined(), run: async () => { await stopRecording(); return undefined; } },
    transcribe: { input: z.object({ id, modelId, language: z.string().min(2).max(12) }), run: ({ id, modelId, language }) => {
      if (!hasAudio(store.get(id), store.folder(id))) throw new Error('The audio of this meeting is no longer there');
      jobs.add(id, modelId, language);
      return undefined;
    } },
    rewrite: { input: z.object({ id, styleId: z.string().max(60), modelId }), run: ({ id, styleId, modelId }) => { jobs.addRewrite(id, styleId, modelId); return undefined; } },
    chooseRewrite: { input: z.object({ id, rewriteId: z.string().nullable() }), run: ({ id, rewriteId }) => {
      if (rewriteId && !store.rewrite(id, rewriteId)) throw new Error('That version no longer exists');
      store.update(id, { activeRewrite: rewriteId });
      changed();
      return undefined;
    } },
    reviewRewrite: { input: z.object({ id, rewriteId: z.string(), blockId: z.string(), checked: z.boolean(), text: z.string().trim().min(1).max(20_000).optional() }), run: ({ id, rewriteId, blockId, ...change }) => {
      store.reviewRewrite(id, rewriteId, blockId, change);
      changed();
      return undefined;
    } },
    saveStyle: { input: styleSchema, run: (style) => { styles.save(style); changed(false); return undefined; } },
    removeStyle: { input: z.object({ id: styleSchema.shape.id }), run: async ({ id }) => {
      const style = styles.list().styles.find((s) => s.id === id);
      if (!style) throw new Error('That style no longer exists');
      const { response } = await dialog.showMessageBox(window!, {
        type: 'question', buttons: [style.builtIn ? 'Restore' : 'Delete', 'Cancel'], defaultId: 1, cancelId: 1,
        message: style.builtIn ? `Restore "${style.name}" to how it came?` : `Delete the style "${style.name}"?`, detail: style.builtIn ? 'Your changes to its prompt are lost.' : 'Texts that were made with it are kept.',
      });
      if (response === 0) { styles.remove(id); changed(false); }
      return response === 0;
    } },
    checkOllama: { input: z.undefined(), run: async () => { await rewriters.refresh(); return undefined; } },
    cancelTranscription: { input: z.object({ id }), run: ({ id }) => { jobs.cancel(id); return undefined; } },
    chooseTranscript: { input: z.object({ id, transcriptId: z.string() }), run: ({ id, transcriptId }) => {
      if (!store.transcript(id, transcriptId)) throw new Error('That version no longer exists');
      store.update(id, { activeTranscript: transcriptId });
      changed();
      return undefined;
    } },
    keepAudio: { input: z.object({ id, keep: z.boolean() }), run: ({ id, keep }) => { store.update(id, { keepAudio: keep }); changed(); return undefined; } },
    rename: { input: z.object({ id, title: z.string().trim().min(1).max(200) }), run: ({ id, title }) => { store.update(id, { title }); changed(); return undefined; } },
    remove: { input: z.object({ id }), run: async ({ id }) => {
      if (recording?.meetingId === id) throw new Error('Stop the recording first');
      if (jobs.has(id)) throw new Error('This meeting is still being worked on. Wait, or press Cancel first');
      const { response } = await dialog.showMessageBox(window!, {
        type: 'question', buttons: [`Move to ${BIN}`, 'Cancel'], defaultId: 1, cancelId: 1,
        message: `Delete "${store.get(id).title}"?`, detail: `The audio and all transcripts are moved to the ${BIN}, where you can restore them.`,
      });
      if (response !== 0) return false;
      await closePlayback(id);
      await shell.trashItem(store.folder(id));
      changed();
      return true;
    } },
    export: { input: z.object({ id, format: z.enum(['md', 'txt', 'srt', 'vtt']) }), run: ({ id, format }) => {
      const meeting = store.get(id), rewrite = meeting.activeRewrite ? store.rewrite(id, meeting.activeRewrite) : undefined;
      const from = rewrite?.transcript ?? meeting.activeTranscript, transcript = from ? store.transcript(id, from) : undefined;
      if (!transcript) throw new Error('This meeting has no transcript yet');
      const options = { format, timestamps: settings.exportTimestamps, speakers: settings.exportSpeakers };
      const text = rewrite ? exportRewrite(meeting, rewrite, transcript, options) : exportTranscript(meeting, transcript, options);
      const dir = path.join(store.folder(id), 'exports'), name = `${path.basename(store.folder(id)).split('_').slice(2).join('_') || 'transcript'}${rewrite ? `-${rewrite.style.id}` : ''}`;
      fs.mkdirSync(dir, { recursive: true });
      // An earlier export may contain your corrections, so it is never replaced.
      let file = `${name}.${format}`;
      for (let n = 2; fs.existsSync(path.join(dir, file)); n++) file = `${name}-${n}.${format}`;
      writeFileSafely(path.join(dir, file), text);
      return { file };
    } },
    openFolder: { input: z.object({ id }), run: async ({ id }) => { await shell.openPath(store.folder(id)); return undefined; } },
    showExport: { input: z.object({ id, file: z.string() }), run: ({ id, file }) => { shell.showItemInFolder(path.join(store.folder(id), 'exports', path.basename(file))); return undefined; } },
    saveSettings: { input: settingsSchema.partial(), run: (change) => {
      // Only fields that were sent are changed; the schema would otherwise fill the others with defaults.
      if (change.meetingsFolder !== undefined || change.modelsFolder !== undefined) throw new Error('Use the folder button to change folders');
      if (change.deleteAudioDays !== undefined || change.rememberVoices !== undefined) throw new Error('This setting has its own command');
      if (change.ollamaAddress !== undefined) change = { ...change, ollamaAddress: localAddress(change.ollamaAddress) };
      apply(change);
      if (change.rewriting === false) { jobs.cancelRewrites(); rewriters.cancelAll(); }
      if (change.ollamaAddress !== undefined || change.rewriting !== undefined) void rewriters.refresh();
      return undefined;
    } },
    deleteAudioAfter: { input: z.object({ days: settingsSchema.shape.deleteAudioDays }), run: async ({ days }) => {
      const now = due(store, days).length;
      if (now) {
        const { response } = await dialog.showMessageBox(window!, {
          type: 'question', buttons: [`Move to ${BIN}`, 'Cancel'], defaultId: 1, cancelId: 1,
          message: `Delete the audio of ${now === 1 ? '1 meeting' : `${now} meetings`} now?`, detail: `Their last transcript is more than ${days} days old. The text is kept, but without the audio you cannot listen again or use another model. Others follow when they are old enough.`,
        });
        if (response !== 0) return false;
      }
      apply({ deleteAudioDays: days });
      await deleteOldAudio();
      return true;
    } },
    setOpenAtLogin: { input: z.object({ on: z.boolean() }), run: ({ on }) => {
      if (!app.isPackaged) throw new Error('Only the installed app can start by itself');
      app.setLoginItemSettings({ ...LOGIN, openAtLogin: on, enabled: on });
      changed(false);
      return undefined;
    } },
    startAudioTest: { input: z.undefined(), run: async () => {
      if (recording || starting) throw new Error('A recording is running, so its levels are shown there');
      audioTest?.stop();
      const test = audioTest = new AudioTest(effective(), (level) => send({ type: 'level', level }), () => { if (audioTest === test) audioTest = undefined; changed(false); });
      changed(false);
      await test.start();
      return undefined;
    } },
    stopAudioTest: { input: z.undefined(), run: () => { audioTest?.stop(); return undefined; } },
    openSystemSettings: { input: z.object({ page: z.enum(['microphone', 'sound']) }), run: async ({ page }) => {
      await shell.openExternal(MAC ? `x-apple.systempreferences:com.apple.preference.security?${page === 'microphone' ? 'Privacy_Microphone' : 'Privacy_ScreenCapture'}` : page === 'microphone' ? 'ms-settings:privacy-microphone' : 'ms-settings:sound');
      return undefined;
    } },
    showAbout: { input: z.object({ what: z.enum(['licences', 'log']) }), run: async ({ what }) => {
      const file = what === 'log' ? path.join(app.getPath('userData'), 'logs/app.log') : path.join(app.isPackaged ? process.resourcesPath : path.join(root, 'dist'), 'licences.txt');
      if (!fs.existsSync(file)) throw new Error(what === 'log' ? 'No problems have been logged' : 'The licence texts are only part of the installed app');
      const problem = await shell.openPath(file);
      if (problem) throw new Error(problem);
      return undefined;
    } },
    chooseFolder: { input: z.object({ setting: z.enum(['meetingsFolder', 'modelsFolder']) }), run: async ({ setting }) => {
      const { filePaths: [folder] } = await dialog.showOpenDialog(window!, { properties: ['openDirectory', 'createDirectory'], defaultPath: effective()[setting] });
      if (!folder) return undefined;
      if (recording || starting || importing || jobs.states.length || models.busy) throw new Error('Wait until recording, importing, transcription and downloads have finished before changing folders');
      // An upgrade replaces everything in the app's own folder.
      if (app.isPackaged && isInside(folder, path.join(path.dirname(process.execPath), MAC ? '../..' : '.'))) throw new Error('Choose a folder outside the app\'s own folder, which is emptied by every upgrade');
      apply({ [setting]: folder });
      if (setting === 'meetingsFolder') {
        store = new MeetingStore(folder);
        void deleteOldAudio();
      }
      changed();
      return undefined;
    } },
    installModel: { input: z.object({ id: modelId }), run: async ({ id }) => { const rewriter = rewriters.find(id); await (rewriter ? rewriters.install(rewriter) : models.install(id)); return undefined; } },
    cancelInstall: { input: z.object({ id: modelId }), run: ({ id }) => { models.cancel(id); rewriters.cancel(id); return undefined; } },
    removeModel: { input: z.object({ id: modelId }), run: async ({ id }) => {
      if (jobs.states.some((j) => j.modelId === id)) throw new Error('This model is in use');
      const rewriter = rewriters.find(id);
      const { response } = await dialog.showMessageBox(window!, { type: 'question', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1, message: `Remove ${(rewriter ?? models.find(id))?.name}?`, detail: `You can download it again later. Your transcripts are kept.${rewriter ? ' Other programs that use this model through Ollama lose it too.' : ''}` });
      if (response === 0) await (rewriter ? rewriters.remove(rewriter) : models.remove(id));
      return response === 0;
    } },
    dismissNotice: { input: z.object({ id: z.number() }), run: ({ id }) => { notices.splice(0, notices.length, ...notices.filter((n) => n.id !== id)); changed(); return undefined; } },
  };

  function apply(change: Partial<Settings>): void {
    settings = settingsSchema.parse({ ...settings, ...change });
    saveSettings(settingsFile, settings);
    catalogue = readCatalogue();
    useShortcut();
    look();
    changed();
  }

  function look(): void {
    nativeTheme.themeSource = settings.theme;
    if (!window) return;
    const zoom = settings.textSize / 100, { width, height } = screen.getDisplayMatching(window.getBounds()).workAreaSize;
    window.webContents.setZoomFactor(zoom);
    // Larger text needs a larger window, as far as the screen allows.
    window.setMinimumSize(Math.min(width, Math.round(720 * zoom)), Math.min(height, Math.round(480 * zoom)));
    const [w, h] = window.getSize() as [number, number], [minW, minH] = window.getMinimumSize() as [number, number];
    if (w < minW || h < minH) window.setSize(Math.max(w, minW), Math.max(h, minH));
  }

  ipcMain.handle('command', async (e, name: unknown, input: unknown) => {
    if (!isPage(e.senderFrame?.url)) throw new Error('Not allowed');
    if (typeof name !== 'string' || !Object.hasOwn(commands, name)) throw new Error('Unknown command');
    const command = commands[name as keyof Commands] as { input: z.ZodType; run(input: unknown): unknown };
    const sent = name === 'saveSettings' ? Object.keys((input ?? {}) as object) : null;
    const parsed = command.input.parse(input) as object;
    return command.run(sent ? Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.includes(k))) : parsed);
  });

  // The window may read device names for the settings page, but only the hidden capture window can record.
  session.defaultSession.setPermissionCheckHandler((_w, permission) => permission === 'media');
  session.defaultSession.setPermissionRequestHandler((_w, _permission, done) => done(false));

  servePlayback(() => store);
  if (loaded.problem) notice('warning', loaded.problem);
  try {
    for (const m of store.recover()) notice(m.error ? 'error' : 'info', m.error ? `"${m.title}": ${m.error}` : `The app closed while recording "${m.title}". The audio was saved and is ready to transcribe.`);
    removeUnfinishedImports(store.root);
    jobs.resume();
  } catch (e) { notice('error', `The meetings folder could not be read: ${message(e)}`); }

  nativeTheme.themeSource = settings.theme;
  // A Mac starts the app at login without the argument.
  const atLogin = process.argv.includes('--hidden') || (MAC && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin);
  const hidden = atLogin && settings.setupDone && settings.keepInTray;
  window = new BrowserWindow({ show: !hidden, backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d1f' : '#ffffff', width: 1080, height: 760, minWidth: 720, minHeight: 480, title: 'Meeting Transcriber', autoHideMenuBar: true, webPreferences: { preload: path.join(root, 'dist/preload/ui.js') } });
  void window.loadFile(page).then(look);
  window.webContents.on('did-start-loading', () => audioTest?.stop());
  window.on('hide', () => audioTest?.stop());
  void deleteOldAudio();
  setInterval(() => void deleteOldAudio(), CHECK_AUDIO_MS);
  window.on('focus', () => void rewriters.refresh());
  void rewriters.refresh();
  window.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (!settings.keepInTray) { quit(); return; }
    window!.hide();
    if (!toldAboutTray) tray?.tell('Meeting Transcriber is still running. Quit it from this icon.');
    toldAboutTray = true;
  });
  let toldAboutTray = false;
  tray = new TrayIcon({ open: showWindow, toggleRecording, quit });
  useShortcut();
  app.on('second-instance', showWindow);
  app.on('activate', showWindow); // a click on the Dock icon of a Mac
  app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); quit(); } });
  app.on('will-quit', () => { jobs.shutdown(); audioTest?.stop(); importing?.abort.abort(); index?.close(); });
}

function isPage(url: string | undefined): boolean {
  try { return !!url && fileURLToPath(url) === page; } catch { return false; }
}
