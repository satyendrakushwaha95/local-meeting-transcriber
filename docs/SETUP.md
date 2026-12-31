# Setup and requirements

- [Requirements](#requirements)
- [Install on Windows](#install-on-windows)
- [Prepare and test on a Mac](#prepare-and-test-on-a-mac)
- [Upgrade, move or remove](#upgrade-move-or-remove)
- [Problems during setup](#problems-during-setup)
- [Build it yourself](#build-it-yourself)

## Requirements

The app was tested on one laptop: Windows 11, Core Ultra 7 155H, 32 GB of memory and an RTX 4050 with 6 GB. The lower figures below are estimates from what it used there.

| | Needed | Better |
|---|---|---|
| Windows | 64-bit Windows 10 or 11, Intel or AMD | Windows 11 |
| Mac | Apple Silicon, macOS 14.2 or later | |
| Memory | 8 GB | 16 GB. Qwen3-ASR used up to 2.3 GB for a one-hour meeting |
| Disk for the app | 350 MB | |
| Disk for models | 100 MB with TinyASR only | 1.1 GB for both languages; 4.4 GB with rewriting |
| Disk for meetings | 230 MB per hour while recording | 29 MB per hour afterwards, as Opus |
| Graphics card | Not needed for transcription | 6 GB or more for rewriting. Without one, rewriting is much slower |
| Internet | Only to download models | |
| Sound | A microphone | Headphones, so your microphone does not hear the other side |

Rewriting also needs [Ollama](https://ollama.com/download), a free open-source program. Everything else works without it.

The app stops you from recording with less than 1 GB of free disk space.

## Install on Windows

1. Run `release\Meeting Transcriber Setup 0.5.0.exe`. It installs for your account only and needs no administrator rights.
2. If Windows warns about an unknown publisher, choose **More info**, then **Run anyway**. The installer has no paid certificate.
3. The app opens with a setup page:

| Step | What to do |
|---|---|
| **Meetings folder** | Keep `Documents\Meetings` or choose another. Avoid folders that OneDrive uploads; the app warns you |
| **Test microphone and sound** | Say something, then press **Play test sound**. Both lines should get a ✓ |
| **Languages** | Tick English, Hindi or both, then press **Download**. If you already have the models, for example in this project's `models` folder, press **Use models from a folder** instead |
| **Readable text and summaries** | Optional. Turn on **Rewriting**, then follow the steps: install Ollama, press **Look again**, then **Download** |

4. Press **Start using the app**. Downloads continue in the background.

You can repeat this later with **Settings → Run setup again**.

**Before the first real meeting:** make a two-minute test call with someone, with your usual headphones, and check that both sides appear in the transcript.

## Prepare and test on a Mac

The app builds, passes the unit tests and records on one Mac, an Apple M5 Pro with macOS 27.3. Not every check below has been done yet, so go through them before you rely on it.

You need an Apple Silicon Mac with macOS 14.2 or later, and [Node.js 24](https://nodejs.org).

1. Copy the project folder to the Mac, **without** `node_modules`, `dist` and `release`. Include `models` to avoid downloading them again.
2. Open Terminal in that folder and run these one at a time:

   ```bash
   npm install
   ```

   ```bash
   npm test
   ```

   ```bash
   npm run installer:mac
   ```

3. Open the `.dmg` file in `release` and drag the app to **Applications**. Start it from there. **Do not test with `npm start`:** macOS would then ask for permissions for Terminal instead of the app, and the other side could stay silent.
4. Allow the microphone and the recording of system audio when macOS asks.
5. Go through the setup page, then check these points:

| Check | Expected |
|---|---|
| **Test microphone and sound** | ✓ for both. If the computer's sound stays silent, follow the link to the system settings, allow the app, and start it again |
| Record two minutes while a video plays | Live text for both "Me" and "Others" |
| Stop | A final transcript with speakers |
| A mixed Hindi and English recording | Both scripts appear |
| Close the window, then press Ctrl+Alt+R | A recording starts. The icon is in the menu bar |
| Copy and paste in **Edit** | Works |
| Force the app to quit while recording, then open it again | The recording is still there |
| Delete a meeting | It is in the Trash |

If something fails, write down the step and the message, and open the log with **Settings → Open log**. The log has no transcript text.

The app is not signed by an Apple developer. It opens normally on the Mac that built it. On another Mac, macOS blocks it until you allow it under **System Settings → Privacy & Security**. After each new build, macOS may ask for the permissions again.

## Upgrade, move or remove

**Upgrade:** quit the app from its icon near the clock, then run the newer installer. Settings, models and meetings stay. It refuses to upgrade while the app is running, so it cannot cut off a recording.

**Back up:** copy the meetings folder. It has everything about your meetings, in ordinary files.

**Move to another computer:** install the app there, copy the meetings folder and choose it in Settings. Remembered voices do not work on another computer, because they are encrypted for this account.

**Remove:** uninstall it from Windows Settings. Your meetings, models and settings stay. To delete the settings and downloaded models too, delete this folder:

```
%APPDATA%\meeting-transcriber
```

On a Mac, move the app to the Trash. The settings are in `~/Library/Application Support/meeting-transcriber`.

## Problems during setup

| Problem | What to do |
|---|---|
| Nothing heard from the microphone | Check that it is not muted and is chosen in the list. In Windows, open **Privacy & security → Microphone** and let desktop apps use it |
| Nothing heard from the computer | Turn up the volume, check which speakers or headphones Windows uses, and play the test sound again |
| A download stops | Press **Download** again. It continues where it stopped |
| The voice model or another model is missing | Open **Models** and download it there |
| "Ollama" is not found | Start Ollama, then press **Look again** |
| The shortcut does not work | Another program uses it. Choose another in **Settings → Recording** |
| The app does not open a second time | It is already running. Look for its icon near the clock |

## Build it yourself

You need Node.js 24. On Windows, no compiler is needed.

```powershell
npm install
```

```powershell
npm run installer
```

The installer appears in `release`. Other commands are in the [README](../README.md#develop).
