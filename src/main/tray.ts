import { Menu, nativeImage, Notification, Tray, type NativeImage } from 'electron';

export interface TrayActions { open(): void; toggleRecording(): void; quit(): void }

/** Always shows whether a recording is running, and keeps the app reachable when its window is closed. */
export class TrayIcon {
  private readonly tray = new Tray(dot(false));
  private recording: boolean | undefined;

  constructor(private readonly actions: TrayActions) {
    if (process.platform !== 'darwin') this.tray.on('click', actions.open); // on a Mac a click opens the menu, and would open the window as well
    this.show(false);
  }

  /** A short message beside the icon, for when the window is not in view. */
  tell(content: string): void {
    if (process.platform === 'win32') this.tray.displayBalloon({ title: 'Meeting Transcriber', content, icon: dot(!!this.recording), noSound: true });
    else new Notification({ title: 'Meeting Transcriber', body: content, silent: true }).show();
  }

  show(recording: boolean): void {
    if (recording === this.recording) return;
    this.recording = recording;
    this.tray.setImage(dot(recording));
    this.tray.setToolTip(recording ? 'Meeting Transcriber: recording' : 'Meeting Transcriber');
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open', click: this.actions.open },
      { label: recording ? 'Stop recording' : 'Start recording', click: this.actions.toggleRecording },
      { type: 'separator' },
      { label: 'Quit', click: this.actions.quit },
    ]));
  }
}

/** A ring when idle and a red dot while recording, readable on light and dark taskbars. */
function dot(recording: boolean): NativeImage {
  const size = 32, pixels = Buffer.alloc(size * size * 4), [r, g, b] = recording ? [224, 54, 44] : [72, 160, 146];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const distance = Math.hypot(x - 15.5, y - 15.5), edge = (radius: number) => Math.min(1, Math.max(0, radius - distance + 0.5));
    const alpha = recording ? edge(13) : edge(14) - edge(9) + edge(4);
    // Bitmaps are blue, green, red, alpha, with the colours already multiplied by alpha.
    pixels.set([b * alpha, g * alpha, r * alpha, 255 * alpha], (y * size + x) * 4);
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
}
