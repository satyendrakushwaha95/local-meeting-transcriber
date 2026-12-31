import { app, BrowserWindow, desktopCapturer, MessageChannelMain, session, systemPreferences, type MessagePortMain } from 'electron';
import path from 'node:path';
import type { LevelEvent } from '../core/api.js';
import { message } from '../core/files.js';
import { peaks, type Block } from '../core/recorder.js';
import type { Settings } from '../core/settings.js';

const dist = (...p: string[]) => path.join(app.getAppPath(), 'dist', ...p);

/** A hidden window that may use the microphone and the computer's sound. Nothing is captured until startCapture. */
export function captureWindow(): BrowserWindow {
  const captureSession = session.fromPartition('capture');
  const allowed = (permission: string) => permission === 'media' || permission === 'display-capture';
  captureSession.setPermissionRequestHandler((_w, permission, done) => done(allowed(permission)));
  captureSession.setPermissionCheckHandler((_w, permission) => allowed(permission));
  captureSession.setDisplayMediaRequestHandler((request, done) => {
    // Only the sound is used, but a picture has to be offered too. On a Mac, listing the screens would need permission to
    // record the screen as well, so this empty window offers itself.
    if (process.platform === 'darwin') { done(request.frame ? { video: request.frame, audio: 'loopback' } : {}); return; }
    void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then(([screen]) => done(screen ? { video: screen, audio: 'loopback' } : {}));
  });
  return new BrowserWindow({
    show: false,
    webPreferences: { session: captureSession, preload: dist('preload/capture.js'), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
}

/** connect must give the window a port for the audio. */
export async function startCapture(window: BrowserWindow, settings: Settings, connect: () => void): Promise<void> {
  if (process.platform === 'darwin' && !await systemPreferences.askForMediaAccess('microphone')) throw new Error('NotAllowedError');
  await window.loadFile(dist('capture/index.html'));
  connect();
  const { microphone, systemSound, echoCancellation, noiseSuppression } = settings;
  await window.webContents.executeJavaScript(`startCapture(${JSON.stringify({ microphone, systemSound, echoCancellation, noiseSuppression })})`, true);
}

const LONGEST_MS = 180_000;

/** Shows how loud the microphone and the computer are, without saving anything. */
export class AudioTest {
  private readonly window = captureWindow();
  private port: MessagePortMain | undefined;
  private readonly timer = setTimeout(() => this.stop(), LONGEST_MS);
  stopped = false;

  constructor(private readonly settings: Settings, private readonly level: (level: LevelEvent) => void, private readonly ended: () => void) {
    this.window.once('closed', () => this.stop());
  }

  async start(): Promise<void> {
    const since = Date.now();
    try {
      await startCapture(this.window, this.settings, () => {
        const { port1, port2 } = new MessageChannelMain();
        this.port = port2;
        port2.on('message', ({ data }) => {
          if (this.stopped || data === 'end') return;
          const { me, others } = peaks(data as Block);
          this.level({ durationMs: Date.now() - since, peak: { me, ...(this.settings.systemSound ? { others } : {}) }, silentMs: {} });
        });
        port2.start();
        this.window.webContents.postMessage('port', null, [port1]);
      });
    } catch (e) {
      if (this.stopped) return; // you left the page before the devices were open
      this.stop();
      throw new Error(explain(e));
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    this.port?.close();
    if (!this.window.isDestroyed()) this.window.destroy();
    this.ended();
  }
}

export function explain(e: unknown): string {
  const text = message(e);
  if (/NotFoundError|Requested device not found/.test(text)) return 'No microphone was found';
  if (/NotAllowedError|Permission denied/.test(text)) return 'Access to the microphone or computer sound was refused. Allow it in the system privacy settings';
  if (/NotReadableError|Could not start audio source/.test(text)) return 'The microphone is in use by another program or did not start';
  return text.replace(/^Error invoking.*?: /, '');
}
