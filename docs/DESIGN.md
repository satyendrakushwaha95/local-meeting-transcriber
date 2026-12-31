# Meeting Transcriber: design and implementation plan

Status: milestones 0 to 5 are built for Windows (version 0.5.0, 30 December 2026). Milestone 6, macOS, builds, starts and records on one Mac, but not every check there is done. Results are in sections 3.1 to 3.7. Still needed from you: a real one-hour meeting, a real mixed Hindi and English meeting, a week of normal use, your review of five rewritten meetings, and the remaining checks on your Mac.

Other documents: [product](PRODUCT.md), [setup and requirements](SETUP.md), [user guide](USER_GUIDE.md).

"Meeting Transcriber" is a working name.

## 1. Summary

A desktop app that records your meetings, transcribes them on your own computer, stores everything in folders you control, and can rewrite the transcript into cleaner text. Windows comes first and macOS second, from one codebase.

Five rules shape the design:

1. **The recording is sacred.** A failure in transcription, rewriting or the window must never lose audio.
2. **Every model is replaceable.** Live, final and rewriting models are chosen separately and described in configuration.
3. **Originals are never overwritten.** Each transcription or rewrite adds a new version.
4. **Meeting content stays on the computer.** There is no online model option.
5. **Every model is open source.** Section 4.4 defines this and how the app enforces it.

### Changes from the earlier proposals

- **Open source only.** Parakeet v3 and Nemotron 3.5 are no longer defaults, and LFM3 and online models are removed. Section 4.4 explains why.
- **Cohere Transcribe 2 Nano comes later.** It is open source, but the released runtime (sherpa-onnx 2.0.4) does not support it. Support was merged on 12 December 2026, after that release.
- **New defaults:** TinyASR for live text, and Qwen3-ASR or Whisper Turbo for final transcripts.

## 2. Scope

### Included

- Record microphone and computer sound as two separate tracks
- Live transcript during the meeting
- More accurate final transcript afterwards
- Switch models, and re-transcribe any old recording
- Compare two transcript versions
- Rewrite into light clean-up, readable text, or summary with action items
- Meeting history, search, and playback synchronised with the text
- Export to Markdown, plain text, and SRT and VTT subtitles. The stored files are JSON
- Import an existing audio file
- Identify different speakers (milestone 5)

### Not included at first

- A bot that joins meetings
- Video or screen recording
- Accounts, sync or sharing
- Automatic meeting detection
- Mobile apps

## 3. What has been checked

These points come from published documentation and source code. Section 3.1 lists what was then tested on your laptop.

| Point | Finding | Effect on the design |
|---|---|---|
| Computer sound on Windows | Electron supports it directly | No virtual audio driver needed |
| Computer sound on macOS | Needs macOS 14.2 or later and a permission. If permission is denied, the track is silent with no error | The app must detect a dead track itself |
| sherpa-onnx 2.0.4 | Has Node packages for Windows and for Intel and Apple Macs | Main speech runtime, no compiler needed |
| Whisper and Qwen3-ASR | 2.0.4 includes Node examples for both | Used in the first version |
| Model licences | Checked on each model's page | See section 4.4 |
| Cohere 2 Nano | Merged after 2.0.4 | Added later |
| TinyASR in sherpa-onnx | Merged 29 December 2026, after 2.0.4 | Use TinyASR's own WebAssembly file for now |
| Speaker separation | 2.0.4 runs voice-matching models | Used in milestone 5 |
| Ollama | Can force replies into a fixed JSON structure | Makes rewriting checkable |

**Your laptop:** Core Ultra 7 155H, 32 GB RAM, RTX 4050 with 6 GB, about 65 GB free disk, Node 24 and Ollama installed. The only chat model in Ollama is `kimi-k3:cloud`, which runs online and will not be used.

### 3.1 Milestone 0 results

Measured on your laptop on 30 December 2026, on mains power, inside Electron. The speech was a 137-second mock meeting spoken by Windows voices, which is much easier than a real meeting.

| Model | Time for one hour of audio | Peak memory | Word errors, mock meeting | Word errors, 2 clips of human speech |
|---|---|---|---|---|
| TinyASR | 2.5 minutes | 235 MB | 2.7% | 7.6% |
| Qwen3-ASR 0.6B | 10 minutes | 1.8 GB | 0% | 1.5% |
| Whisper large-v3 Turbo | 14 minutes | 1.6 GB | 0% | 4.5% |

The two human clips total 66 words, so differences there mean little. The two larger models used 6 threads and 12-second pieces.

| Test | Result |
|---|---|
| Record microphone and computer sound together | Works; both tracks had exactly the same length |
| Transcribe the recorded computer sound | 0% errors with Qwen3-ASR and Whisper, 2.7% with TinyASR |
| Echo cancellation, speakers at 54% | Removed the other side from the microphone track completely. With it off, the microphone track was transcribed with 0% errors |
| Live text delay | Usually 0.4–0.7 seconds for grey text and 0.8–1.3 for settled text |
| Processor use while recording with live text | 3–4% of the whole processor |
| App killed while recording | Both files were intact and could be transcribed. At most 2.1 seconds were missing, which includes the time taken to start |

What this changed:

- **Audio cuts need padding.** Cutting exactly where speech was detected lost a quiet word in both larger models. Each piece now extends 0.4 seconds earlier and 0.2 seconds later.
- **12-second pieces instead of 30.** They were as fast, used less memory and give more precise times.
- **Live text needs one process per track.** With both sides talking at once, a single process was busy 90% of the time, which leaves no margin on a slower or unplugged laptop.
- **Noise is a weak point.** On a clip with music, shouting and traffic, all three models differed from the supplied text on 32–41% of words. Section 3.2 has the cause and the improvement.

Not tested: Hindi or mixed speech (no recording was available), a real meeting app, long recordings, battery power and macOS. The Hindi TinyASR pack loads and transcribed the English clip with no errors, which is encouraging for mixed speech but does not prove it.

### 3.2 Milestone 1 results

Measured on the same laptop on 30 December 2026. Speech was again mostly spoken by Windows voices.

| Model | Word errors, simulated one-hour meeting | Peak memory, one hour | Time per hour of audio, running alone |
|---|---|---|---|
| TinyASR | 1.1% | 0.5 GB | 3 minutes |
| Qwen3-ASR 0.6B | 0.7% | 2.3 GB | 11 minutes |
| Whisper large-v3 Turbo | 0.7% | 1.9 GB | 17 minutes |

The hour is the mock meeting repeated with the two sides taking turns, and with the speakers sometimes heard by the microphone. Times come from the 137-second clip. In the one-hour run, all three models and other tests ran at once, and took 8, 20 and 26 minutes.

| Test | Result |
|---|---|
| Record another program's sound through the speakers, then transcribe it | Under 5% word errors with TinyASR, and nothing from the speakers appeared as "Me" |
| Whole app killed while recording | Audio kept, repaired and offered at the next start |
| Recorder killed, capture window crashed, capture window frozen, in one recording | Recording continued each time. About 6 seconds were lost in total, almost all in the freeze, which takes 5 seconds to notice |
| Simulated 4-hour recording | Both tracks the same length; memory grew by less than 100 MB |
| Transcription process killed, or the app killed during transcription | Reported and can be retried; finished pieces are not repeated |
| One minute of room noise and key clicks | No invented text from any model |
| Real TinyASR download, cancelled and continued | Continued where it stopped and passed its checksum |

What this changed:

- **Noise: the earlier explanation was wrong.** Detection was finding the speech. Words were lost because pieces were too long, Whisper had too low a limit on its output, and models sometimes gave up on loud pieces. Long speech is now cut at its quietest moment, the limit is higher, and a doubtful piece is tried again in halves. On the noisy clip, errors went from 37% to 26% with Qwen3-ASR and from 49% to 34% with Whisper. TinyASR did not improve (34% before, 38% after). Noise remains a weak point.
- **Echo cancellation needs the `all` mode.** The normal mode removes only sound played by this app, not by Zoom or Teams. With `all`, the speakers were about 20 dB quieter in the microphone track.
- **A frozen capture window is detected.** If no audio arrives for 5 seconds, capture is restarted. Devices are also reopened when the computer wakes.

Not tested: Hindi or mixed speech, Zoom, Teams or Meet, real sleep and wake, a real headset being plugged in (this was simulated), battery power and macOS.

### 3.3 Milestone 2 results

Measured on the same laptop on 30 December 2026, on mains power.

**Mixed Hindi and English.** About half of your meetings are mixed, so all models were compared on this. The speech was a 98-second mock meeting (199 words) spoken by the two Hindi voices of Windows, transcribed by the app's full process. "Payment" and "पेमेंट" count as the same word.

| Model, Hindi selected | Clean speech | With voices and noise behind it | With heavy noise |
|---|---|---|---|
| TinyASR Hindi (default) | 11–13% | 22% | 63% |
| Whisper large-v3 Turbo | 8% | 51% | 117% |
| Qwen3-ASR 0.6B | 13–17% | 47% | 86% |

- **TinyASR Hindi is the default** because it is far better once there is noise, and writes more English words in English letters. On clean speech the two are too close to call. Over 100% means more invented words than real ones.
- **English must not be selected for a mixed meeting.** The models then translate the Hindi, garble it or leave it out: "कल सुबह तक" became "tomorrow morning". The meeting page can change the language and transcribe again.
- **One English word appears in two scripts**, even within one transcript. Search, comparison and echo removal therefore also compare how words sound. 52 common word pairs are recognised, and 10 pairs that only look alike are kept apart.
- **TinyASR varies from run to run of nearly the same audio.** Moving a clip by a few thousandths of a second changed its errors from 5% to 14%, with a mean of 9%. Small differences in these tables, including live against final text, mean nothing.
- Computer voices are easier than people. These figures compare models; they do not predict your meetings.

**First real recording.** You recorded 22 seconds (40 words) of your own mixed speech. The transcript had one wrong word, with switches between Hindi and English inside sentences written correctly. In a later comparison from the Opus copy, TinyASR and Whisper had equal scores and Qwen3-ASR had almost three times as many errors. This is encouraging, but too short to choose a model by, and nobody else was speaking.

| Test | Result |
|---|---|
| Live text while recording another program's speech | Under 8% word errors in English; 9% in one mixed recording, where the final transcript had 17% |
| 25 minutes of continuous live text | Memory levelled off at about 275 MB per track; 2 times faster than needed, or 2.7 times in low-power mode |
| Live text process killed during a recording | Restarted; no audio was lost |
| Opus instead of WAV | A tenth of the size. No measurable loss: 7.3% mean errors against 7.8% for WAV, over 18 variations of three clips. 64 kbps was no better than 32. One earlier clip with heavy noise was about 3 points worse |
| App killed while audio was being made smaller | No audio lost; it was finished at the next start |
| Search in 500 meetings of 200 lines | About 0.1 seconds. Building the index from nothing took 11 seconds |

Not tested: a real mixed meeting with several people, Zoom, Teams or Meet, real sleep and wake, a real headset being plugged in, battery power, macOS, and a real press of the shortcut (the test calls it from inside the app).

### 3.4 Milestone 3 results

Measured with Qwen3.5 4B through Ollama 0.40.14 on this laptop's RTX 4050, using made-up meetings of 8 to 40 lines in English and in mixed Hindi and English. I compared the results with their sources by hand. This is a small sample and none of it is real speech.

| Style | English | Mixed Hindi and English |
|---|---|---|
| Light clean-up | Good. Nothing changed in 19 lines | Good on messy speech. Nothing changed in 8 lines |
| Readable | Good. No number, name or "not" changed in 59 lines | Meaning kept. Sometimes barely changes the text, or spells English words in Devanagari |
| Summary | Good, with some doubtful task owners | **Weak.** Some decisions were wrong, and one was not flagged |

**The wrong decision that was not flagged:** the speaker said the client would pay for extra licences, and the summary said the client would not be charged. A stricter question to the model did not catch it either. The summary screen therefore says that decisions and tasks need comparing with the original.

What the tests changed:

- **Translation:** at first the model translated mixed speech into English. The language rule was rewritten, and a passage that is still translated after a second try keeps its original words.
- **No examples in prompts:** the model copied an example sentence into a meeting as if someone had said it.
- **A second look at summaries:** the model checks every claim against its cited lines. On 24 claims it caught all 10 false ones and wrongly doubted 3 of 14 true ones. In whole summaries it did less well, as the case above shows.
- **Finer sources:** summaries cite single lines instead of paragraphs.

| Measure | Result |
|---|---|
| Speed | About 30 tokens a second |
| 525 English words, Readable | 17 seconds, so about 5 minutes for an hour of speech |
| 260 mixed words, Readable | 14 to 28 seconds, so roughly 8 to 15 minutes for an hour |
| 500 English words, Summary | 28 to 48 seconds |
| Graphics memory | About 4 GB, released when the work ends |

The hour figures are calculated, not measured.

### 3.5 Milestone 4 results

The installer is `release/Meeting Transcriber Setup 0.5.0.exe`, 109 MB. It installs for the current user, without questions or administrator rights.

| Test | Result |
|---|---|
| Install, use, upgrade, uninstall | Passed. Settings, models, meetings and "Start with Windows" survive the upgrade. Uninstalling removes only the program |
| Without developer tools | Passed with only Windows' own folders on the path. No library came from Node.js or this project. All three speech engines worked. **Not tried on a second Windows account or computer** |
| Folder names with a space, an accent and Hindi letters | Passed for the program, models and meetings |
| Upgrade while the app is running | Refused with a message, and the app keeps running |
| All app tests on the packed app | Passed, including the live mixed Hindi and English recording that other sound had disturbed in milestone 3 |
| Accessibility | An automatic check (axe) finds no problems on any page in light and dark. Setup works with the keyboard alone. Text can grow to 150%. No screen reader was tried |
| Simulated 4-hour meeting, TinyASR (version 0.5.0) | Transcribed in 15 minutes and converted to Opus in 6. 0.6% word errors in the last minutes, 2 speakers found, at most 1.1 GB of memory for the whole app |
| Using that meeting, 3,819 lines | Opens in 0.3 seconds, search 0.6, start editing 0.9 |
| 30-minute recording with live text, Hindi profile, artificial microphone (version 0.5.0) | One file, no gaps, live text to the last second. Memory grew by about 110 MB. A 45-minute run passed before milestone 5. **Four hours of recording in real time was not tried** |
| The same recording while many other tests ran | No sound lost, but live text used up to 760 MB instead of 265. It needs more memory when it falls behind, and keeps it until the recording ends |

What the tests changed:

- **Upgrades wait for you.** The standard installer ends a running app by force, which could cut off a recording.
- **Models download one at a time.** Two models that share a file could damage each other's download.
- **Accessibility:** unlabelled table columns and progress bars, echo lines too pale to read, and a selected button that became unreadable under the mouse.
- **Folders inside the app's own folder are refused**, because every upgrade empties it.

Windows may show an "unknown publisher" warning, because the installer has no paid certificate.

### 3.6 Milestone 5 results

One small model, CAM++ (28 MB), describes how a voice sounds. The app compares 1.5-second windows of speech, groups those that sound alike and gives each group a name. Measured on this laptop on 30 December 2026.

| Test | Result |
|---|---|
| 24 made-up calls cut from recordings of 10 real people | 95% of speaking time had the right speaker, or 94% with noise or phone quality. The number of people was right in nearly all of them |
| The same with computer voices | 77–81%. Some Windows voices are almost the same voice |
| Time for one hour of meeting | About 2 minutes, before the transcription starts |
| Word errors with speakers told apart | Unchanged with TinyASR and Qwen3-ASR; 8.5% instead of 8.0% with Whisper on mixed speech |
| Rename, join, correct one line, see the new name in search results, set the number of people | Passed in the real app |
| Remembered voices | Off by default. Asks about consent, encrypts the file, names the person in the next meeting, and deletes everything when turned off |

What the tests changed:

- **One model instead of two.** The usual method adds the pyannote model. It gave similar results here and took about 4 times longer, so it is not used.
- **Very short voices are joined to the nearest one.** Laughter and noise otherwise became extra speakers.
- **TinyASR's audio is no longer cut where the speaker changes.** Cutting raised its errors on a mixed meeting from 13% to 21%. It reports when each word was said, so words are divided between speakers afterwards. The other models do not, so their audio is still cut.

**Not tested:** your own meetings, because none are saved yet, and people talking over each other, which gives each moment to one person only. The labels on a real call may be worse than these figures.

### 3.7 Milestone 6: what is ready

The macOS version builds, starts and records on one Mac. **Not every check there is done.** It has its own installer command, permission texts, menu and wording, and reports a silent sound track. [SETUP.md](SETUP.md) has the steps for your Mac.

## 4. Models

### 4.1 Speech models

| Model | Role | Download | Languages | Published word error rate | Licence |
|---|---|---|---|---|---|
| TinyASR | Live; final, default for Hindi and mixed | About 30–38 MB per pack | 75, one per recording | 7.8% English, 10.4% Hindi | Apache 2.0 |
| Qwen3-ASR 0.6B | Final, default for English | 879 MB | 30, including Hindi | 4.4% English | Apache 2.0 |
| Whisper large-v3 Turbo | Final | 564 MB | About 100, including Hindi | Not found for Turbo; the larger Whisper v3 has 4.1% English | MIT |
| Cohere Transcribe 2 Nano | Final, later | 516 MB | 14, not Hindi | 5.8% English (leaderboard average) | Apache 2.0 |

Figures are for the FLEURS test unless stated, and come from different publishers. FLEURS is clear, read speech, so expect more errors in meetings. Milestone 1 measures the models on your recordings, and that result decides the defaults.

A separate 28 MB model, CAM++, tells speakers apart. It does not depend on the language, although it was trained on Chinese and English speech.

TinyASR is the default for Hindi and mixed speech because of the measurements in section 3.3. Models trained specially for mixed speech exist, such as [Whisper-Hindi2Hinglish](https://huggingface.co/Oriserve/Whisper-Hindi2Hinglish-Prime) (Apache 2.0), which writes everything in English letters. They need converting first, so they are worth trying only if your own mixed meetings show that the current models are not good enough.

### 4.2 Rewriting models

| Model | Size in Ollama | Use | Licence |
|---|---|---|---|
| Qwen3.5 4B | 3.3 GB | Default | Apache 2.0 |
| Qwen3.5 2B | 2.7 GB | Lighter option | Apache 2.0 |
| Gemma 4 E2B | 4.3 GB (`qat` version) | Alternative | Apache 2.0 |

Speech runs on the CPU and rewriting on the GPU, so they do not compete for the 6 GB of graphics memory.

### 4.3 Profiles

A profile is a named set of choices, picked when you start recording.

| Profile | Live | Final | Rewrite |
|---|---|---|---|
| English meeting | TinyASR, `en` | Qwen3-ASR | Readable |
| Hindi + English meeting | TinyASR, `hi` | TinyASR, `hi` | Off; start it yourself |
| Low power | Off | TinyASR | Off |

You can edit, copy or delete all of them. Hindi and mixed meetings share one profile, because the same models are best for both.

### 4.4 Open-source rule

**A model qualifies only if its weights carry a licence approved by the Open Source Initiative (OSI), such as Apache 2.0 or MIT.** These allow free use, change and sharing, including commercially.

| Model | Licence | Result |
|---|---|---|
| TinyASR, Qwen3-ASR, Whisper Turbo, Cohere 2 Nano | Apache 2.0 or MIT | Allowed |
| Qwen3.5, Gemma 4 | Apache 2.0 | Allowed |
| Silero voice detection | MIT | Allowed |
| CAM++ voices | Apache 2.0 | Allowed |
| pyannote segmentation 3.0 | MIT | Allowed, but not needed |
| WeSpeaker and NeMo TitaNet voices | CC BY 4.0 | Excluded, for the same reason as Parakeet |
| Parakeet v3 | CC BY 4.0 | Excluded. Permissive, but a content licence that OSI has not approved |
| Nemotron 3.5 | OpenMDW 1.1 | Excluded. Permissive, and submitted to OSI in August 2026, but I found no approval |
| LFM3 | LFM 1.0 | Excluded. Bars commercial use by companies with revenue of $10 million or more |
| `kimi-k3:cloud` and other online models | Not applicable | Excluded. They run on someone else's server |

How the app enforces it:

- Every catalogue entry must state its licence and a link to it.
- The app refuses to download or load a model whose licence is not on the approved list. This includes models you add yourself.
- Ollama models are checked by exact name against the catalogue, and `:cloud` names are always refused.
- The Models screen shows each licence, and licence texts are stored beside the model.
- An automated test fails if a built-in entry breaks the rule.

The approved list is a configuration file, so you can allow Parakeet or Nemotron later if you decide their terms are acceptable.

**One limit:** an open licence on the weights does not mean the training data is public. OSI's separate definition of open-source AI also asks for training code and data details. TinyASR comes closest here, as it publishes training scripts and names its main dataset. I have not confirmed that any of these models meets that stricter definition.

The main runtimes are open source too: sherpa-onnx is Apache 2.0 and Ollama is MIT.

## 5. Architecture

```
┌────────────────────────── Electron app ───────────────────────────┐
│                                                                    │
│  UI window ◄──────► Main process ◄──────► SQLite index             │
│  (React)            settings, jobs,                                │
│                     tray, shortcuts                                │
│                         │                                          │
│  Capture window         │ starts and supervises                    │
│  (hidden)               ▼                                          │
│   mic ────┐        ┌──────────────┐      ┌──────────────────────┐  │
│           ├─PCM──► │ Recorder     │─PCM─►│ Speech worker        │  │
│   system ─┘        │ writes audio │      │ sherpa-onnx, TinyASR │  │
│                    └──────┬───────┘      └──────────┬───────────┘  │
│                           ▼                         ▼              │
│                    Meeting folder ◄──── transcripts, rewrites      │
│                                                     ▲              │
│                                       Main process ──► Ollama     │
└────────────────────────────────────────────────────────────────────┘
```

| Part | Responsibility | If it crashes |
|---|---|---|
| Main process | Settings, job queue, database, windows | Recording stops; audio already written is recovered at next start |
| UI window | Display only | Reload it; recording continues |
| Capture window | Read both audio sources on one clock | Restart capture, mark the gap |
| Recorder | Write audio to disk and nothing else | Restart, continue in a new audio part |
| Speech worker | Load models and transcribe. One process per live track, and a new one for each final job so its memory is released | Restart; recording continues, the final pass fills gaps |
| Ollama | A separate program that runs the language model. The main process only sends text and checks replies, so it needs no worker | The job stops with a message; the transcript is untouched |

The recorder is deliberately tiny and separate. Speech libraries are native code and the likeliest part to crash, so they never share a process with it.

### 5.1 Technology

| Area | Choice | Reason |
|---|---|---|
| Shell | Electron 45 | Captures system sound on both platforms |
| Language | TypeScript | One language throughout |
| UI | React with Vite | Widely used, quick to change |
| Speech | `sherpa-onnx-node` 2.0.4 and TinyASR WebAssembly | No compiler required |
| Database | SQLite with full-text search | One local file |
| Validation | Zod | Checks settings, files and messages |
| Tests | Vitest and Playwright | Logic tests and full-app tests |
| Packaging | electron-builder | Windows and macOS installers |

Tested together and pinned: Electron 45.8.3, `sherpa-onnx-node` 2.0.4, TypeScript 7.1.2, and TinyASR at commit `c2e03f2`. Audio files are converted with `mediabunny` 1.66.8 (MPL 2.0) and the browser's own codecs. The other packages are pinned when they are first used.

### 5.2 Repository layout

```
voice-transcription/
  docs/                    design, product, setup and user guide
  config/
    models.json            built-in model catalogue
    licences.json          approved open-source licences
    prompts/               default rewriting styles
  src/
    main/                  app start, windows, tray, jobs, settings
    preload/               the narrow bridge between UI and main
    ui/                    React screens
    capture/               hidden window and audio worklet
    convert/               hidden window that converts audio files
    workers/recorder/      audio writer
    workers/live/          live text, one process per track
    workers/speech/        engines and transcription pipeline
    core/                  shared types, schemas, storage, exports, rewriting and its checks
    tools/evaluate.ts      model comparison command
  build/                   icon and installer rules
  tools/licences.mjs       collects the licence texts for the installed app
  electron-builder.yml     what the installer contains
  tests/
    unit/                  logic tests
    app/                   tests that drive the real app
    installer/             installs, upgrades and removes the app
    endurance/             very long meetings
    fixtures/              short audio samples and expected text
```

`core` has no Electron dependency, so most logic can be tested without opening the app.

## 6. Recording

### 6.1 Capture

1. The hidden window opens the chosen microphone and the system sound. The video that comes with system capture is discarded.
2. Both feed one audio context at 16 kHz, giving them a shared clock so the tracks stay aligned.
3. An audio worklet sends each track as 16-bit mono blocks to the recorder.
4. The recorder writes to disk first, then forwards a copy to the speech worker.

16 kHz mono is what the speech models consume. Higher-quality storage can be added as an option later.

### 6.2 Protection against loss

- Audio is written continuously and flushed to disk every 2 seconds (configurable).
- The WAV header is refreshed at each flush, so a partial file remains playable.
- `meeting.json` says `recording` until a clean stop. At startup, any such meeting is repaired and offered for transcription.
- The computer is prevented from sleeping while recording. If it sleeps anyway, a new audio part starts and the gap is recorded.
- Recording warns below 5 GB of free disk and stops cleanly below 1 GB.

### 6.3 Problems to detect

| Problem | Behaviour |
|---|---|
| Microphone unplugged | Switch to the default device, mark the time, notify |
| A track is silent for 60 seconds | Show a warning beside its level meter |
| macOS permission denied | Detect the ended track and explain how to fix it |
| Output device changed | Reopen system capture |
| Other side heard through speakers | Echo cancellation on the microphone, then duplicate-text removal (section 7.4) |

System capture records **all** computer sound, including music and notifications. The app will say so.

## 7. Transcription

### 7.1 Engine interface

Every speech engine implements the same contract, so the rest of the app never knows which model is running.

```ts
interface SpeechEngine {
  openLive?(language: string, lowPower: boolean): LiveSession;
  transcribe(audio: Float32Array, language: string): Promise<EngineSegment[]>;
}
```

Each job runs in its own process, so ending the process releases the model and cancels the work. Live text uses one process per track. The recorder writes audio to disk first and only then passes a copy on, so live text can never delay or damage a recording.

First engines: `tinyasr-wasm` (live and final) and `sherpa-offline` (Qwen3-ASR and Whisper, later Cohere).

### 7.2 Model catalogue

The entries are in `config/models.json`. Each one states:

| Field | Meaning |
|---|---|
| `id`, `name`, `languages`, `roles` | How it appears in the app |
| `engine`, `architecture`, `runtime` | Which adapter runs it |
| `licence`, `includes` | Licence of the model and of everything bundled with it |
| `downloads` | Address, exact size and SHA-256 of each file |
| `files` | Where each part is after unpacking |

TinyASR has one entry per language pack.

- The app offers only models that pass the open-source rule and support the chosen role and language.
- Your own entries go in a separate `models.user.json`, which app updates never touch.
- A new model of a known architecture needs only a catalogue entry. A new architecture needs a small adapter.
- GitHub publishes no checksum for the Whisper archive, so the value above is from our own download. The Qwen3-ASR archive is a community conversion and matched its published checksum.
- Downloads can resume, are checked against their SHA-256, and are unpacked into a temporary folder before use.

### 7.3 Live and final passes

**Live:** each track has its own session. Grey text may still change; black text is settled. If the live pass falls more than 10 seconds behind, it skips forward and marks a gap. The final pass is unaffected.

**Final:**

1. Find speech in each track with Silero voice detection. If speakers are to be told apart, group the voices on the other side.
2. Cut at pauses into pieces of up to 12 seconds, widened slightly into the pause on each side. A cut is kept wherever the other side speaks, so the order of speakers is right. Speech without pauses is cut at its quietest moment. These cuts supply the times when a model gives none, as with Qwen3-ASR.
3. Transcribe each piece, saving progress after each one so a stopped job can resume. If the output looks cut off or repetitive, try the piece again in halves, and flag it if it is still doubtful.
4. Merge both tracks by start time.
5. Remove echoed duplicates.
6. Apply your corrections list.
7. Name the speakers: a remembered name, or Speaker 1, Speaker 2 and so on in order of appearance. A single voice stays "Others".
8. Save a new transcript version and update search.

### 7.4 Echo removal

Without headphones, your microphone also hears the other side. A "Me" segment is hidden when it overlaps an "Others" segment in time and their text is nearly the same. It is marked as an echo rather than deleted, and you can show it again. Very short replies such as "yes" are never removed.

### 7.5 Vocabulary

- **Corrections list:** find and replace, for example `cube control` → `kubectl`. Works with every model, in both scripts.
- **Hints:** names and terms passed to models that accept them. Support varies, so each catalogue entry states it.

## 8. Rewriting

### 8.1 Styles

| Style | What it does | Structure |
|---|---|---|
| Light clean-up | Punctuation, fillers, false starts | One output per original segment |
| Readable | Clear sentences and paragraphs | Each paragraph lists its source segments |
| Summary | Overview, decisions, action items, open questions | Each item links to its source segments |

Each style is an editable prompt file with the variables `{{language}}`, `{{vocabulary}}` and `{{segments}}`. You can add your own styles. A style also sets the structure and the language to write in: as spoken, English or Hindi. Summaries are in English unless you change that. Your own and changed styles are in the app data folder under `prompts`; the built-in ones can always be restored.

Readable joins consecutive lines of one speaker into paragraphs of up to 90 words before the model sees them. Each paragraph therefore has known sources.

### 8.2 Process

1. Split the transcript into chunks that fit the model, with a little preceding text for context.
2. Request a reply in a fixed JSON structure.
3. Check the reply (section 8.3).
4. Try every failed or flagged part once more and keep the better answer. If there is still no reliable answer, keep the original text for that part and mark it.
5. For summaries, summarise each chunk, combine the results, then have the model check each claim against its cited lines. A decision or task that the combining step dropped is added back.
6. Release graphics memory when finished.

### 8.3 Checks against invented content

| Check | Action |
|---|---|
| Every source segment is covered | Retry |
| Source references exist | Retry |
| Numbers, dates and amounts match, also between "पंद्रह हज़ार" and "15,000" | Retry, then flag |
| Names in the output appear in the source or vocabulary, in either script | Retry, then flag |
| Hindi words that nobody said, because Hindi names have no capital letter | Retry, then flag |
| Text was translated although it should not be | Retry, then keep the original |
| Summary claims are supported by the cited lines | Flag |
| "Not", "never", "नहीं", "मत" and similar words are lost or added | Retry, then flag |
| Output is far shorter or longer than the source | Retry, then flag |

These checks reduce mistakes but cannot catch all of them. In a summary, leaving something out is not flagged. You can mark a flagged passage as right or change its text; the model's words are kept in the file. Exports mark what is still unchecked.

The original always stays one click away, and clicking any sentence plays its audio.

### 8.4 Local only

Rewriting uses Ollama on this computer. The app accepts only a local address (`127.0.0.1` or `localhost`) and refuses Ollama's `:cloud` models, which would send text to a server. There is no setting to enable online models.

Before each use, the app also checks that the installed model is the exact version in the catalogue. This stops an online or unknown model from being used under an approved name.

## 9. Storage

### 9.1 Folders

```
<Meetings folder>/
  2026-12-30_1400_project-sync/
    meeting.json
    audio/
      me.001.wav
      others.001.wav
    transcripts/
      live_tinyasr_20261230-140000.json
      final_qwen3-asr_20261230-150312.json
      partial_qwen3-asr.jsonl      only while a transcription is unfinished
    rewrites/
      readable_qwen3.5-4b_20261230-150640.json
    exports/
      project-sync.md
```

The folders are the source of truth. The database is only an index and can be rebuilt from them, so you can back up, move or read meetings without the app.

### 9.2 `meeting.json`

```json
{
  "schemaVersion": 1,
  "id": "0b6f6c1e-...",
  "title": "Project sync",
  "startedAt": "2026-12-30T14:00:00+05:30",
  "durationMs": 3600000,
  "status": "ready",
  "profile": "english",
  "language": "en",
  "tags": ["project-x"],
  "tracks": [
    { "id": "me", "label": "Me", "parts": [{ "file": "audio/me.001.wav", "offsetMs": 0 }] },
    { "id": "others", "label": "Others", "parts": [{ "file": "audio/others.001.wav", "offsetMs": 0 }] }
  ],
  "gaps": [],
  "activeTranscript": "final_qwen3-asr_20261230-150312",
  "activeRewrite": "readable_qwen3.5-4b_20261230-150640"
}
```

`activeRewrite` is the rewrite on screen, or null for the transcript. `shrinkAudio` is true while the audio waits to be converted to Opus. `keepAudio` protects the audio from automatic deletion, and `audioRemovedAt` says when it was deleted. Status moves through `recording`, `recorded`, `transcribing`, `ready`, or `needs-attention`.

### 9.3 Transcript version

```json
{
  "schemaVersion": 1,
  "id": "final_qwen3-asr_20261230-150312",
  "kind": "final",
  "model": { "id": "qwen3-asr-0.6b-int8", "licence": "Apache-2.0", "runtime": "sherpa-onnx 2.0.4" },
  "settings": { "language": "en", "threads": 6 },
  "segments": [
    {
      "id": "s0001",
      "track": "me",
      "speaker": "Me",
      "startMs": 1240,
      "endMs": 4810,
      "text": "Let's start with the release date.",
      "echoOf": null,
      "flags": []
    }
  ]
}
```

A segment is flagged `doubtful` when its text may be incomplete. Your manual edits are saved as a new version of kind `edited`, linked to the version they came from by `basedOn`. Live text is saved as kind `live`. `recognised` lists the speakers who were named by a remembered voice. Renaming a speaker changes the version in place, and the rewrites made from it.

A rewrite file uses the same idea: style, model, the whole prompt, source transcript, and output blocks that each list `sourceSegments` and any `flags`. `checked` marks what you reviewed, and `generated` keeps the model's words where you changed them.

Remembered voices are in `voices.json` in the app's data folder, not with the meetings. Windows or macOS encrypts them for your account, so they do not work on another computer.

### 9.4 Database

```sql
CREATE TABLE meetings (
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  signature TEXT NOT NULL,      -- changes when the meeting must be read again
  title TEXT NOT NULL,
  started_at TEXT NOT NULL,
  sound TEXT NOT NULL           -- how the words sound, to match the other script
);
CREATE TABLE segments (
  rowid INTEGER PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  segment_id TEXT NOT NULL,
  speaker TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  sound TEXT NOT NULL
);
CREATE VIRTUAL TABLE titles_fts USING fts5(title, sound, content='meetings', content_rowid='rowid');
CREATE VIRTUAL TABLE segments_fts USING fts5(text, sound, content='segments', content_rowid='rowid');
```

The database only serves search. A damaged one is replaced and rebuilt from the folders without asking. Unfinished work is recorded in each `meeting.json`, so there is no table for it.

Only the active transcript of each meeting is searchable, which avoids duplicate results.

### 9.5 Disk use

| Format | Two tracks, per hour | 100 hours |
|---|---|---|
| WAV | About 230 MB | About 23 GB |
| Opus at 32 kbps per track | About 29 MB | About 2.9 GB |

Recording is always WAV, because it survives crashes. By default the app converts to Opus after the final transcript succeeds, reads the new file back and compares it with the WAV, and only then removes the WAV. You can keep WAV instead. Re-transcribing from Opus may be slightly less accurate.

### 9.6 Safe writing and deletion

- JSON files are written to a temporary file and then renamed, so they are never half-written.
- Each file has a `schemaVersion`. Older files are upgraded after a backup is made.
- Deleting a meeting moves it to the Recycle Bin or Trash.
- Automatic deletion is off by default. When on, it moves audio to the Recycle Bin and keeps the text. It counts from the newest transcript, so an old file that you import today is safe. Meetings without a final transcript, and those you mark "Keep it", are never touched. The app asks first if a new rule would delete something at once.

## 10. Settings

Settings are kept in a readable `settings.json`. Milestone 2 has everything below except hints, rewriting, automatic deletion, starting with Windows, theme and text size, and speakers, which came with milestones 3 to 5. Vocabulary hints, the folder name pattern and automatic export are not built and belong to no milestone yet.

| Group | Setting | Default |
|---|---|---|
| Recording | Microphone; system sound on or off | System default; on |
| | Echo cancellation; noise suppression | On; off |
| | Flush interval | 2 seconds |
| | Start/stop shortcut | Ctrl+Alt+R |
| | Consent reminder before recording | On |
| Transcription | Live transcript | On |
| | Live, final models and language | From the profile |
| | CPU threads | 6 |
| | Start final pass automatically | On |
| | Live transcript on battery | On |
| | Pause length and maximum piece | 0.4 and 12 seconds |
| | Speech detection level | 0.5 |
| | Echo removal and its sensitivity | On; medium |
| Speakers | Tell speakers apart; remember voices | On; off |
| Vocabulary | Corrections and hints | Empty |
| Rewriting | Model, style | Qwen3.5 4B, Readable |
| | Rewrite automatically | Off |
| | Prompts, temperature, words at a time | Editable; 0.1; 400 |
| | Ollama address | `http://127.0.0.1:11434`; only this computer |
| Storage | Meetings folder | `Documents/Meetings` |
| | Folder name pattern | `{date}_{time}_{title}` |
| | Audio format after transcription | Opus |
| | Delete audio after | Never |
| | Models folder | App data folder |
| Models | Approved licences | OSI-approved only |
| Export | Formats, timestamps, speaker names | Markdown; on; on |
| | Export automatically to a folder | Off |
| App | Start with Windows; keep in tray | Off; on |
| | Theme and text size | System; medium |

If `Documents` is synced by OneDrive, recordings would be uploaded. The app then uses a folder outside it by default, and shows a warning in setup and Settings if you choose one inside.

## 11. Screens

**Main window**

```
┌───────────────┬──────────────────────────────────────────────────┐
│ ● Record      │ Project sync              30 Dec, 14:00 · 60 min │
│ Profile: Eng ▾│ [Transcript] [Readable] [Summary] [Compare]      │
│               │ Version: Qwen3-ASR ▾          Re-transcribe  ⋯   │
│ Search…       ├──────────────────────────────────────────────────┤
│               │ 00:01  Me      Let's start with the release date.│
│ Today         │ 00:05  Others  We're aiming for the 15th.        │
│  Project sync │ 00:11  Me      Is testing finished?              │
│ Yesterday     │                                                  │
│  Client call  │                                                  │
│               ├──────────────────────────────────────────────────┤
│ Settings      │ ▶  00:05 ━━━━●──────────────── 60:00   1.0×      │
└───────────────┴──────────────────────────────────────────────────┘
```

**While recording**

```
┌──────────────────────────────────────────────────┐
│ ● 12:41   Project sync              [ Stop ]     │
│ Me      ▮▮▮▮▮▯▯▯   Others  ▮▮▯▯▯▯▯▯              │
│ Others  We're aiming for the 15th.               │
│ Me      Is testing fin…                          │
└──────────────────────────────────────────────────┘
```

| Screen | Purpose |
|---|---|
| First run | Meetings folder, microphone test, system sound test, model downloads |
| Meeting | Read, edit, play, compare, rewrite, export |
| Compare | Two versions side by side with differences highlighted |
| Models | Download, remove and test models; see size, licence and measured speed |
| Settings | Everything in section 10 |
| Jobs | Progress, cancel, retry, and readable error details |

A tray icon always shows whether recording is on.

## 12. Privacy and security

- Models run locally. The app has no analytics and no automatic crash uploads.
- It connects only to download models you choose, and to Ollama on this computer.
- The UI has no direct access to files or Node. It uses a small set of validated commands.
- External pages cannot load in the app, and transcript text is always displayed as plain text.
- Downloads are allowed only from catalogue addresses and must match their checksum.
- Logs contain events and errors, not transcript text. The installed app keeps at most 2 MB in `logs/app.log`.
- The installed program runs only its own packed code, which is checked at each start.
- Recordings are **not encrypted by the app**. Windows device encryption or BitLocker is recommended.
- Voices are remembered only for people you choose, after you turn the setting on. A voiceprint can identify a person and may need their permission by law.
- You remain responsible for telling participants and following local recording laws. The reminder helps but does not give legal cover.

## 13. Performance targets

These are goals. Sections 3.1 to 3.6 have the measurements so far.

| Measure | Target |
|---|---|
| Audio lost if the app is killed | 2 seconds or less |
| Live text delay | Under 3 seconds |
| Final pass for a 60-minute meeting | Under 30 minutes with Qwen3-ASR or Whisper; under 5 with TinyASR |
| Average CPU while recording with live text | Under 25% |
| Longest supported meeting | 4 hours |
| Search across 500 meetings | Under 0.5 seconds |

## 14. Testing

| Type | What it covers |
|---|---|
| Unit | Merging, echo removal, chunking, rewrite checks, exports, settings, upgrades |
| Storage | Interrupted writes, damaged files, database rebuild |
| Engine | A short known clip through every model, compared with expected text |
| Crash | Kill each process during recording and confirm the audio survives |
| Endurance | A simulated 4-hour recording, watching memory and track alignment |
| Full app | Record, stop, transcribe, search, export |
| Real use | Zoom, Teams and Meet, with and without headphones |

### Choosing models with your meetings

1. Record two or three representative meetings, with participants' agreement.
2. You correct about 10 minutes of transcript by hand. This is the reference.
3. `npm run evaluate` runs each model and reports word error rate, missed names and terms, speed and memory.
4. The results set your profile defaults.

Ten minutes is enough to expose large differences, not small ones.

## 15. Implementation plan

Each milestone ends with something you can use or decide on. The next begins after you accept it.

### Milestone 0: prove the risky parts

- [x] Create the project and pin versions that work together
- [x] Record microphone and system sound in Electron on this laptop
- [x] Run Qwen3-ASR and Whisper Turbo inside an Electron worker process
- [x] Run TinyASR's WebAssembly file in the same type of process
- [x] Measure speed and memory for each

**Done when:** a small test window records both tracks and all three models transcribe a clip.
**If it fails:** if system capture fails, evaluate a native Windows capture module. If native speech fails inside Electron, run it as a separate Node program.

### Milestone 1: reliable recording and switchable models

- [x] Capture window, recorder process, flush and crash recovery
- [x] Folder structure, `meeting.json`, validation and safe writes
- [x] Settings, model catalogue, downloads and checksums
- [x] Open-source licence check, with its automated test
- [x] Two speech engines covering three models, and the final transcription pipeline
- [x] Track merging and echo removal
- [x] Lose less speech in noisy recordings
- [x] Basic window: record, stop, meeting list, transcript, change model
- [x] Markdown and text export
- [x] Model comparison tool

**Done when:** a real one-hour meeting is recorded, survives a forced crash test, and is transcribed by all three models. You then choose defaults.
**Still open:** the real one-hour meeting, and your choice of defaults.

### Milestone 2: daily use

- [x] Live transcript, with one process per track
- [x] SQLite index, search and database rebuild
- [x] Playback synchronised with text
- [x] Editing, version history and compare
- [x] Profiles, corrections list, shortcut and tray
- [x] Opus conversion and disk warnings
- [x] Audio import, SRT and VTT export
- [x] Mixed Hindi and English: profile, search in both scripts, changing a meeting's language

**Done when:** you use it for a week of normal meetings without losing a recording.
**Still open:** the week of use, and a check on one of your own mixed meetings with other people in it.

### Milestone 3: readable text

- [x] Ollama provider and model picker
- [x] Three styles with editable prompts
- [x] Fixed output structure, checks and flags
- [x] Side-by-side view and links to audio
- [x] Local-address check and refusal of `:cloud` models

**Done when:** you review five rewritten meetings and find no unflagged change to a number, name or decision.

Built and tested with made-up meetings (section 3.4). Your review of five real ones is still open. Based on the results so far, Light clean-up and Readable can meet this goal, but summaries of mixed speech probably cannot with this model.

### Milestone 4: Windows installer

- [x] First-run setup
- [x] Installer, icon and upgrade test that keeps your data
- [x] Retention rules, OneDrive warning, accessibility check
- [x] Endurance test

**Done when:** it installs and runs on a Windows account without developer tools. Without a paid signing certificate, Windows may show an "unknown publisher" warning.

Built and tested on your account (section 3.5). Installing it on another Windows account or computer is still open.

### Milestone 5: speakers

- [x] Confirm the licence of the voice-matching model before choosing it
- [x] Separate voices within "Others"
- [x] Rename speakers in a meeting
- [x] Optional remembered voices, off by default because voiceprints are sensitive

**Done when:** speaker labels are useful on your recordings. This may need tuning.

Built and tested with made-up calls (section 3.6). Whether the labels are useful on your own recordings is still open.

### Milestone 6: macOS

- [x] Audio permission and dead-track detection, written on Windows
- [x] Installer command for Apple Silicon, written on Windows
- [ ] Build and test on your Mac
- [ ] Signing and notarisation, if you want to distribute it

**Needs:** a Mac with macOS 14.2 or later. An Apple Developer account is needed only for signed distribution.

### Later options

- Cohere 2 Nano, and TinyASR through sherpa-onnx, when released
- Calendar titles and automatic meeting detection
- Questions across all meetings
- Run your own script after a meeting

## 16. Downloads

| Milestone | Items | Approximate size |
|---|---|---|
| 0–1 | Qwen3-ASR 0.6B, Whisper Turbo, TinyASR English and Hindi, TinyASR WebAssembly | 1.5 GB |
| 0–1 | Electron, sherpa-onnx and npm packages | Several hundred MB |
| 3 | Qwen3.5 4B through Ollama | 3.3 GB |
| 5 | CAM++ voices | 29 MB |

Unpacked models take more space than their downloads. Your 65 GB of free disk is enough.

## 17. Risks

| Risk | Likelihood | Response |
|---|---|---|
| Mixed Hindi and English is inaccurate | High | Tested with computer voices only. Test on one of your own recordings before relying on it |
| Echo without headphones | High | Cancellation, duplicate removal, headphone advice |
| Rewriting changes facts | Medium | Checks, flags, original always kept |
| Accents, noise and jargon | Medium | Your own evaluation, corrections list |
| Native speech library conflicts with Electron | Low | Works on Windows in milestone 0, and loads on a Mac |
| Speech is lost in noisy recordings | Medium | Doubtful pieces are retried and flagged; the audio is kept |
| TinyASR is very new and is the only live model | Medium | Pin one version; the final pass does not depend on it |
| Final models are slow on the CPU | Low | 11–17 minutes per hour of audio on mains power; TinyASR is the fast fallback |
| A model changes its licence | Low | Store the licence text with the version you downloaded |
| Speaker labels are unreliable | Medium | "Me" does not depend on them; names can be joined, corrected or turned off |
| The macOS version fails on a real Mac | Medium | It builds, starts and records on one Mac; finish the checks in SETUP.md before relying on it |
| Scope grows | Medium | Accept each milestone before starting the next |

## 18. Decisions for you

The build can start with these defaults. Changing any of them later is possible; the first three affect milestone 1 most.

| # | Decision | Default |
|---|---|---|
| 1 | Meeting languages | English, and Hindi mixed with English, about half each |
| 2 | Meetings folder | `Documents/Meetings`, outside OneDrive |
| 3 | Audio kept after transcription | Opus, never deleted automatically |
| 4 | Model licences | OSI-approved only; Parakeet and Nemotron excluded |
| 5 | Rewriting | Started by you, not automatic |
| 6 | App name | Meeting Transcriber |

## 19. Sources

- [Electron desktop capture](https://github.com/electron/electron/blob/main/docs/api/desktop-capturer.md) and [security guidance](https://github.com/electron/electron/blob/main/docs/tutorial/security.md)
- [sherpa-onnx 2.0.4](https://github.com/k2-fsa/sherpa-onnx/tree/v2.0.4), [Cohere 2 Nano support](https://github.com/k2-fsa/sherpa-onnx/pull/4481), [Cohere timestamps request](https://github.com/k2-fsa/sherpa-onnx/issues/4520), [TinyASR support](https://github.com/k2-fsa/sherpa-onnx/pull/4641)
- [Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B), [Whisper Turbo](https://huggingface.co/openai/whisper-large-v3-turbo), [TinyASR](https://github.com/dkaraush/tinyasr), [Cohere 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano)
- [CAM++](https://modelscope.cn/models/iic/speech_campplus_sv_zh_en_16k-common_advanced), [3D-Speaker](https://github.com/modelscope/3D-Speaker)
- [Ollama API](https://github.com/ollama/ollama/blob/main/docs/api.md), [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-4B), [Gemma 4](https://huggingface.co/google/gemma-4-E2B-it)
- Licences: [OpenMDW 1.1](https://openmdw.ai/license/1-1/), [its OSI submission](https://lists.opensource.org/pipermail/license-review_lists.opensource.org/2026-August/006125.html), [LFM3 licence](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/LICENSE), [Parakeet v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [Nemotron 3.5](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b)
