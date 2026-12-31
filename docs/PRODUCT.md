# Meeting Transcriber: product document

Version 0.5.0, 30 December 2026. See also [setup and requirements](SETUP.md), the [user guide](USER_GUIDE.md) and the [technical design](DESIGN.md).

## What it is

A desktop app that records your meetings, turns them into text on your own computer, and can rewrite that text so it is easier to read. Recordings and text are never uploaded, and every model it uses is open source.

## Who it is for

One person who has many online meetings, about half of them in mixed Hindi and English, and who wants to:

- have a searchable record of every meeting
- keep recordings and text under their own control
- choose and replace the models
- adjust how the app works

## What it does

| Need | What the app does |
|---|---|
| Record any meeting | Records your microphone and the computer's sound, so it works with any meeting program and no bot joins the call |
| Follow along | Shows text while people speak |
| Get an accurate record | Makes a more careful transcript after the meeting |
| Use Hindi and English together | Has a profile for mixed meetings and finds a word in either script |
| Know who spoke | Keeps you apart from the other side, and tells the people on the other side apart |
| Read it easily | Rewrites as a light clean-up, readable paragraphs or a summary, beside the original |
| Find something later | Searches all meetings and plays the audio from any line |
| Correct mistakes | Lets you edit text and speakers, and fixes words that are often misheard |
| Take it elsewhere | Exports Markdown, plain text and subtitles. Imports existing recordings |
| Keep control | Offers a choice of models, profiles, styles, folders, shortcut and how long audio is kept |

## Principles

1. **Never lose a recording.** Audio is saved every 2 seconds, and a crash or power cut leaves what was already saved.
2. **Every model can be replaced.** You can also transcribe an old meeting again with another model.
3. **Originals are kept.** A new transcript, edit or rewrite is a new version. Renaming a speaker is the one exception: it changes the version you are looking at.
4. **Meetings stay on the computer.** The app goes online only to download models you choose.
5. **Open source only.** The app refuses a model without an approved open-source licence, such as Apache 2.0 or MIT.

## Models

| Purpose | Model | Download | Licence |
|---|---|---|---|
| Live text; final text for Hindi and mixed meetings | TinyASR, English and Hindi packs | About 36 MB each | Apache 2.0 |
| Final text for English meetings | Qwen3-ASR 0.6B | 879 MB | Apache 2.0 |
| Alternative for final text | Whisper large-v3 Turbo | 564 MB | MIT |
| Telling speakers apart | CAM++ | 29 MB | Apache 2.0 |
| Rewriting | Qwen3.5 4B, through Ollama | 3.3 GB | Apache 2.0 |
| Alternatives for rewriting | Qwen3.5 2B, Gemma 4 E2B | 2.7 GB, 4.3 GB | Apache 2.0 |

## How well it works

Measured on your laptop, almost entirely with made-up meetings. Expect more mistakes in real ones. Details are in sections 3.1 to 3.6 of the [design](DESIGN.md).

| Quality | Result |
|---|---|
| English, clear speech | About 1 word in 100 wrong |
| Mixed Hindi and English, clear speech | 11–13 words in 100 wrong with the default model |
| Mixed, with noise and other voices behind it | About 22 in 100 wrong |
| Your own 22-second mixed recording | 1 word in 40 wrong |
| Who spoke | Right for about 95% of speaking time |
| Delay of live text | About 1 second |
| Time to transcribe one hour | About 3 minutes with TinyASR, 11 with Qwen3-ASR, 17 with Whisper, plus about 2 to tell speakers apart |
| Longest meeting tested | 4 hours transcribed from a simulated recording; 45 minutes recorded in one go |

## Limits to know about

- **Summaries of mixed Hindi and English are weak.** Some decisions were wrong, and one was not marked as doubtful. Compare decisions and tasks with the original.
- **Heavy noise** makes every model much worse.
- **People talking over each other** are given to one speaker.
- **People in the same room as you** share your microphone and all appear as "Me".
- The app records **everything the computer plays**, including music and notifications.
- Recordings are **not encrypted by the app**. Use BitLocker or device encryption on Windows, or FileVault on a Mac.

## What is not included

A bot that joins meetings, video, accounts, sharing, sync, automatic detection of meetings and a phone app.

## Status

| Milestone | State |
|---|---|
| 0–4: recording, transcription, daily use, rewriting, Windows installer | Built and tested on your laptop |
| 5: speakers | Built and tested with made-up calls |
| 6: macOS | Builds, starts and records on one Mac; not every check is done |

Still open, and only possible with your help:

- a real one-hour meeting in Zoom, Teams or Meet
- a real mixed meeting with several people
- a week of normal use
- a check of five rewritten meetings
- the remaining checks on your Mac

## How to judge it

After a week of normal meetings, the app is good enough if:

- no recording was lost
- you could find what you looked for
- speaker labels needed only small corrections
- no number, name or decision was changed by rewriting without a yellow note

## Ideas for later

- Meeting titles from your calendar
- Questions across all meetings
- Cohere Transcribe 2 Nano for English, once the speech library supports it
- Names and terms given to a model in advance
- Automatic export to a folder
