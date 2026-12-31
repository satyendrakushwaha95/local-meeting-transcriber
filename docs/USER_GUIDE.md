# User guide

To install the app, see [setup and requirements](SETUP.md).

- [Record a meeting](#record-a-meeting)
- [Hindi and English together](#hindi-and-english-together)
- [Read, play and correct](#read-play-and-correct)
- [Who said what](#who-said-what)
- [Rewrite and summarise](#rewrite-and-summarise)
- [Search](#search)
- [Export and import](#export-and-import)
- [Change models](#change-models)
- [Make it yours](#make-it-yours)
- [Privacy](#privacy)
- [When something goes wrong](#when-something-goes-wrong)

## Record a meeting

1. Tell everyone that you are recording. In many places the law requires it.
2. Choose a **Profile**:

   | Profile | Use it when |
   |---|---|
   | **English meeting** | Only English is spoken |
   | **Hindi + English meeting** | Any Hindi is spoken |
   | **Low power, English** | You are on battery. There is no live text |

3. Give the meeting a name if you like, and press **Record**. **Ctrl+Alt+R** does the same from any program.
4. Check that both bars move: **Me** is your microphone, **Others** is the computer's sound.
5. Press **Stop recording** at the end. The careful transcript starts by itself, and you can go on working or record the next meeting.

Good to know:

- **Use headphones.** They keep the other side out of your microphone.
- The app records everything the computer plays, so stop music and mute notifications.
- Grey live text may still change. The transcript made afterwards is usually better.
- Closing the window does not stop a recording. The icon near the clock shows whether one is running.
- If the app or computer stops suddenly, the recording is kept, except for the last few seconds. The next time the app starts, it tells you and the recording is ready to transcribe.

## Hindi and English together

**Choose "Hindi + English meeting" before you start.** With an English profile, Hindi is translated or left out.

If you chose the wrong profile, nothing is lost. Open the meeting, set **Spoken** to Hindi and press **Transcribe again**.

- English words may appear in English letters or in Devanagari, even in the same meeting. "Payment" and "पेमेंट" are treated as the same word in search.
- TinyASR Hindi is the default because it copes best with noise. If a clear recording has many mistakes, try **Whisper large-v3 Turbo** under **Model**.
- If a word is often wrong, add it under **Settings → Corrections**.

## Read, play and correct

- **Play:** click a time to hear that line. The current line is highlighted. You can change the speed beside the player.
- **Correct:** press **Edit**, change the text or the speaker of a line, then **Save as new version**. The earlier version is kept.
- **Versions:** choose one under **Version**. **Compare with** shows two versions side by side with the differences marked.
- **Doubtful lines** are marked where the model may have missed something. Listen to those.
- **Echoes:** lines that your microphone picked up from the speakers are hidden, not deleted. You can show them.
- **Words that are always wrong:** add them under **Settings → Corrections**, for example "cube control" → "kubectl". They apply to new transcripts.

## Who said what

You are always **Me**, because your microphone is recorded separately. The people on the other side become **Speaker 1**, **Speaker 2** and so on. If there is only one, they are called **Others**.

Press **Speakers** in a meeting to:

| Do this | How |
|---|---|
| Find out who a speaker is | Press **Listen** |
| Name them | Type the name. It changes everywhere in this version, in its rewrites and in search results |
| Join two speakers who are the same person | Give both the same name. This cannot be undone, but you can press **Tell speakers apart again** |
| Correct the number of people | Choose it under **People on the other side**, then press **Tell speakers apart again**. This makes a new version, and you give the names again |
| Correct a single line | Use **Edit** and choose the speaker beside the line |

Labels are less reliable when people talk over each other, speak only a few words, or have very similar voices. For meetings recorded before version 0.5.0, press **Tell speakers apart again** or transcribe them again.

### Remember voices

The app can name people by their voice in later meetings. This is off at first, because a voiceprint can identify a person. **Ask people before you save their voice.**

1. Turn on **Settings → Speakers → Remember voices**.
2. In a meeting, press **Speakers**, name the person, and press **Remember voice**.
3. In later meetings the person is named automatically and marked "recognised by voice". Check it: the app can be wrong.

Saving the same person again from another meeting makes recognition better. **Forget** removes one person. Turning the setting off deletes all saved voices.

## Rewrite and summarise

This is off at first, because it needs two things that are not part of the app:

- **[Ollama](https://ollama.com/download)**, a free program that runs language models on your computer
- **a rewriting model**, 3.3 GB for the usual one

Turn on **Settings → Rewriting**. The app explains what is needed, then shows the next step until it is ready. While it is off, the app does not contact Ollama. Texts you already made stay readable.

1. Open a meeting, choose a **Style** and press **Rewrite**.

   | Style | Result |
   |---|---|
   | **Light clean-up** | Fillers removed and punctuation fixed. Closest to what was said |
   | **Readable** | Clear paragraphs |
   | **Summary** | Decisions, tasks and open questions |

2. Read it under **Rewritten**. **Show original** puts the transcript beside it. Click a sentence to hear it.
3. Look at the yellow notes. They mark places where a number, name or "not" may have changed. Press **Looks right**, or **Change** to correct the text.

**Always compare decisions and tasks in a summary with the original**, above all when Hindi was spoken. The app does not catch every mistake. For mixed meetings, Light clean-up is the safest style.

You can change the instructions of each style, or make your own, under **Settings → Styles**.

## Search

Type in **Search all meetings**. It looks in what was said and in meeting names, and each result shows who said it. Click a result to open the meeting at that line. You can write a word in English letters or in Devanagari. Searching for a person finds lines that mention them, not everything they said.

## Export and import

**Export:** choose a format under **Export as**, then press **Export**. The file is saved in the meeting's folder, and **Show in folder** opens it.

| Format | Good for |
|---|---|
| Markdown | Notes, wikis and documents |
| Plain text | Email |
| SRT, VTT | Subtitles for a video |

**Import:** press **Import a recording…** and choose an audio or video file. The original is not changed. Everyone in it is treated as the other side, so your own voice also gets a speaker number. If only one person is heard, they are called **Speaker**.

## Change models

- **For one meeting:** choose another **Model** and press **Transcribe again**. Compare the two versions and keep the better one.
- **For all new meetings:** change the profile under **Settings → Profiles**. Live text and final transcript are chosen separately.
- **To add or remove models:** open **Models**. Each one shows its size and licence.

| Model | Choose it for |
|---|---|
| TinyASR | Speed, low memory, Hindi and mixed speech |
| Qwen3-ASR 0.6B | English |
| Whisper large-v3 Turbo | A second opinion, and clear mixed speech |

To measure models on your own meetings, or to add one that is not in the list, see the [README](../README.md#compare-models-on-your-own-meetings).

## Make it yours

Everything is in **Settings**. The most useful choices:

| Setting | What it changes |
|---|---|
| **Profiles** | Language, models and rewriting style for each kind of meeting |
| **Start and stop shortcut** | The keys that start and stop a recording |
| **Tell speakers apart** | Turn it off to see only "Me" and "Others" |
| **Rewriting** | Shows everything for readable text and summaries. Off at first |
| **Rewrite when a transcript is finished** | Rewrites automatically, in the profile's style |
| **Keep audio as** | Opus is small. WAV is the original, about ten times larger |
| **Delete audio** | Moves old audio to the Recycle Bin after some time and keeps the text. Off at first. Press **Keep it** in a meeting to protect its audio |
| **Start with Windows** | Keeps the shortcut ready. It never records by itself |
| **Theme** and **Text size** | How the app looks |

## Privacy

- Recordings, text and voices stay on this computer. The app has no account and sends no usage data.
- It goes online only to download models. Rewriting uses Ollama on this computer, and online models are refused.
- Meetings are ordinary files in your meetings folder. **Anyone who can open that folder can read and hear them**, so use device encryption.
- If the folder is inside OneDrive or another sync program, that program uploads them.
- **Delete** moves a meeting to the Recycle Bin. Empty it to remove the meeting for good.

## When something goes wrong

| Problem | What to do |
|---|---|
| "Others" stays silent | Check that the meeting's sound plays through this computer, not through a phone or another device. Run **Settings → Run setup again** and test the sound |
| "Me" stays silent | Check that the microphone is not muted and is chosen in **Settings → Recording** |
| The other side appears as "Me" | Use headphones, and turn on **Echo cancellation** and **Hide echoes** |
| Hindi is missing or translated | Set **Spoken** to Hindi and press **Transcribe again** |
| There are too many or too few speakers | Choose the number of people and press **Tell speakers apart again** |
| "Needs attention" beside a meeting | Open it, read the message and try again. Finished parts are not repeated |
| Quiet speech is missing | Lower **Speech threshold** a little and transcribe again |
| Live text falls behind | Close heavy programs. The transcript made afterwards is not affected |
| There is no **Rewrite** button | Turn on **Rewriting** in Settings |
| Rewriting does not start | Check that Ollama is running and the model is installed on the **Models** page |
| The disk is getting full | Keep audio as Opus, turn on **Delete audio**, or remove models you do not use |

For anything else, **Settings → Open log** shows events and errors, without transcript text.
