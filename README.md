# Meeting Transcriber

Records meetings and transcribes them on your own computer with open-source models. It works with mixed Hindi and English.

| Document | For |
|---|---|
| [User guide](docs/USER_GUIDE.md) | Recording, reading, speakers, rewriting, search, problems |
| [Setup and requirements](docs/SETUP.md) | Windows installation, and preparing and testing on a Mac |
| [Product document](docs/PRODUCT.md) | What it does, how well, and its limits |
| [Technical design](docs/DESIGN.md) | How it is built, measurements and plan |
| [Voice Typing for Android](android/README.md) | A separate phone app: notes by voice, and speaking instead of typing in any app. [Download](https://github.com/satyendrakushwaha95/local-meeting-transcriber/releases/tag/voice-typing-v0.2.0) |

## Start

1. Run `release\Meeting Transcriber Setup 0.5.0.exe` and follow the setup page. If you already have models, choose **Use models from a folder**.
2. Choose a profile. Use **Hindi + English meeting** whenever some Hindi is spoken.
3. Press **Record**, or **Ctrl+Alt+R** from any program. Press it again to stop.

Meetings are ordinary folders in `Documents\Meetings`. Settings are in `%APPDATA%\meeting-transcriber\settings.json`.

## Compare models on your own meetings

1. Open a transcribed meeting and export it as Markdown or plain text.
2. Correct about 10 minutes of the exported file while listening to the audio, and delete the rest.
3. Run the comparison, giving the meeting's folder and your corrected file:

```powershell
npm run evaluate -- "C:\path\to\meeting" "C:\path\to\corrected.txt" --minutes 10
```

For mixed speech, look at the **In any script** column. The command reports word errors, speed and memory for each installed model. Add `--terms names.txt`, with one name or term per line, to see which are missed, and `--show` to print each transcript. Listening matters: correcting only what looks wrong makes the model you exported from seem better than it is.

## Add a model

Add an entry to `%APPDATA%\meeting-transcriber\models.user.json`, in the same form as [config/models.json](config/models.json). It must use a supported architecture (`tinyasr`, `qwen3-asr`, `whisper` or, for speakers, `campplus`) and an approved open-source licence. Problems are shown on the Models page. A rewriting model goes under `rewriters` with its exact Ollama name, such as `qwen3.5:4b`.

## Develop

```powershell
npm install
npm start
npm run check
npm test
npm run test:app
npm run installer
npm run installer:mac
npm run test:installer
npm run test:endurance
```

The copy that `npm start` opens shares its settings with the installed app, so only one of them runs at a time. `installer` writes to `release`. `installer:mac` works only on a Mac. `test:installer` tests that file in a temporary folder and refuses to run while the app is installed. `test:endurance` takes more than four hours; set `HOURS` and `MINUTES` for a shorter run. Set `APP_EXE` to a packed app to run the app tests on it.

`test:app` records from your microphone and plays speech aloud for several minutes. What the microphone hears goes into a temporary folder that is deleted at the end. It needs both TinyASR models, Qwen3-ASR and CAM++. Stop other sound first, because the app records everything the computer plays. One test uses the real rewriting model and is skipped if Ollama does not have it.

## Licence

Copyright 2026 Satyendra Kumar Kushwaha. Licensed under the [Apache License 2.0](LICENSE).

This covers the code and documents of this project. The projects and models it uses keep their own licences; the installed app lists them in `licences.txt`. The recordings in `tests/fixtures` are not covered.
