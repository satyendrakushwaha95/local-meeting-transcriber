# Voice Typing for Android

Two things in one app, both by voice and both only on your phone:

- **Notes:** record a note or a meeting and get it as text. Correct it, search it, share it, or save it as a text file or PDF.
- **Typing in other apps:** a small panda floats beside the text field you are in. Tap it, speak, tap it again, and your words are written where the cursor is.

The panda opens its mouth as loud as you speak, so you can see that it hears you.

You can speak Hindi, English, or a mix of the two, and there is nothing to choose: [TinyASR](https://github.com/dkaraush/tinyasr)'s Hindi pack understands all three. It is inside the app, which has no internet permission. Your voice is never saved. Notes are saved as text, on this phone only.

It needs Android 10 or later on a 64-bit (arm64) phone. The app is about 34 MB.

## Install

1. On the phone, [download the app](https://github.com/satyendrakushwaha95/local-meeting-transcriber/releases/tag/voice-typing-v0.2.0) and open the file. It is called `Voice-Typing-0.2.0.apk` so that the link stays the same, but it installs version 0.3.0. Android asks you to allow installing from that source.
2. Open Voice Typing, tap **Record a note**, and allow the microphone. Notes now work.
3. To type in other apps, tap the settings button at the top of the list, then **Turn on** beside **Floating panda**. Turn on **Voice Typing** in Accessibility settings. If Android calls it a restricted setting, open App info, tap ⋮, choose **Allow restricted settings**, and try again.

## Notes

| Do this | To |
|---|---|
| **Record a note**, then **Stop** | Make a note. Recording goes on with the screen off or in another app, and a notification has a Stop button |
| **Record more** | Add to the end of a note |
| Tap the title or the text | Correct it. Changes are saved by themselves |
| Copy, or share | Send the text to another app |
| The arrow at the top while recording | Go back to the list. The recording goes on, and **Open the recording** returns to it |
| ⋮ in a note | Save it as a text file or PDF, or delete it |
| **Export all notes** in the settings | Export all notes, as text files in one ZIP |

A long pause after a sentence starts a new paragraph. Recording stops by itself after 10 minutes without words, or after 6 hours. While recording, the text is saved every few seconds.

**Notes are not backed up.** Removing the app or losing the phone loses them, so export the ones you need. The sound is not kept either, so check important names and numbers while you remember them.

## Typing in other apps

Tap the panda, wait for "Speak now", speak, and tap it again or tap ✓. Tap ✕ to throw it away. Drag the panda to move it.

It never appears for native password fields. In web pages on old versions of Android it can stay visible when you move to a password field, but then it only disappears when tapped. If no text field is ready at the end, the text is copied instead. Listening stops by itself after 30 seconds without words, or after 5 minutes.

## Build

You need JDK 17 or later, the Android SDK (platform 37), NDK 30.0.16248370, and [Rust](https://rustup.rs) with `rustup target add aarch64-linux-android`. Put the SDK's folder in `local.properties` as `sdk.dir=…`, or set `ANDROID_HOME`.

    ./gradlew assembleRelease

The first build downloads the pack named in `../config/models.json` and checks its checksum. The APK is `app/build/outputs/apk/release/app-release.apk`. It is signed with the debug key of the computer that built it, so an update must be built on the same computer, or the old app removed first.

    ./gradlew testDebugUnitTest            # rules for text and files
    ./gradlew connectedDebugAndroidTest    # recognition and PDF, on a connected phone or emulator

## How it works

| Part | Does |
|---|---|
| `TypingService.kt` | An accessibility service: finds the text field, shows the button, writes the text. From Android 13 it writes the way a keyboard does; before that it sets the field's text. |
| `NoteRecorder.kt` | Records a note in the background. |
| `Notes.kt`, `Export.kt` | Keep the notes in a small database, and write them as text, PDF or ZIP. |
| `Dictation.kt` | Records, and runs TinyASR on its own thread. The pack is unloaded after 5 minutes without use. |
| `Look.kt`, `Panda.kt`, `FloatingButton.kt` | How it looks and moves: bottom sheets, the panda and the sound wave. Everything stands still when animations are off in Android. |
| `Text.kt` | Builds the text from TinyASR's events. |
| `native/bridge.c` | Connects Kotlin to TinyASR. |
| `native/tinyasr` | TinyASR's source at commit `c2e03f2`, unchanged (Apache-2.0). |

Two findings from testing with the recordings in `../tests/fixtures`:

- TinyASR's default search (`beam` 4) dropped whole sentences of mixed speech. The app uses the greedy search, as the desktop app does.
- TinyASR works out the last words again when speech ends, and sometimes left out a sentence it had already shown. The app keeps those words. Over 8 runs of a 40-second mixed clip this lowered errors from 34% to 31% on average; English did not change.

## Tested

Version 0.3.0 was installed and tried on a real phone, and works there. The detailed checks were on emulators with Android 10, 11 and 17, with recorded speech as the microphone:

- **Notes:** recording with the screen off, from the home screen and while turning the phone; recording more; titles and search; deleting; closing the app by force while recording; sharing, text, PDF and ZIP; dark mode, landscape and the largest text size.
- **Typing in other apps:** Contacts, Messages, and another app's native and web fields; password and PIN fields; cancelling; dragging. Contacts, the other app and the password fields were checked in version 0.2.0. Turning the phone while speaking made the test app drop its text field, so the text was copied instead of written.

On the clean recordings, 4% of the words were wrong in English and 31% in mixed speech. Many of the latter are English words written in Hindi letters, such as रिफंड.

Not tested in detail: noisy places, long recordings on a real phone, calls, battery use, and apps such as WhatsApp or Gmail.

## Licence

Apache License 2.0: see [LICENSE](../LICENSE). The parts made by others keep their own licences, listed in [native/licences.txt](native/licences.txt) and, in the app, in the settings under **Licences**. The letters are [Anek Devanagari](https://github.com/EkType/Anek), one design for Hindi and English (OFL-1.1).
