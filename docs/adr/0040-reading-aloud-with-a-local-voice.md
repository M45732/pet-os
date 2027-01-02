# 0040 Reading aloud with a local voice

- Status: Accepted
- Date: 2027-01-02

## Context

The owner wants the pet to speak and asked whether the ChatGPT plan or something free and local can do it. Checked on 2027-01-02:

| Option                             | Result                                                                                                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT plan (ADR 0029)            | Only the Responses API with text, images and files. Audio input and transcription are excluded by name; speech output is not offered.                                           |
| Piper with a German voice          | Engine is GPL 3 (with espeak-ng). The app is not open source, so shipping it would need care for every release.                                                                 |
| Supertonic 3                       | Speaks German, but the project was archived in 2026 and the model licence (OpenRAIL) has use restrictions that must be passed on to users.                                      |
| Kokoro                             | No German voice.                                                                                                                                                                |
| **Pocket TTS 4 (Kyutai)**          | Engine MIT, model CC BY 4.0, maintained, German and English, runs on the CPU, has a program without Python. 2.5 to 3 times faster than real time on a 4-core server at 2.3 GHz. |
| Voices of Windows and the browsers | Free, no download, quality depends on the device.                                                                                                                               |

## Decision

- **Windows app:** Pocket TTS as a program of its own beside the app, called per sentence: text in through stdin, sound out through stdout. No port is opened and no file with text is written. CI builds it from a fixed commit.
- **Model and voices are downloaded on a click** (242 MB per language, fixed revision, SHA-256 checked) from Hugging Face and can be deleted again. Our settings file for the engine has only local paths, so it does not go online.
- **Four voices with CC0 recordings.** The engine's own German default voice "juergen" is left out: its source states no licence.
- **The voice of the device** is the default, the fallback while the local voice is missing or fails, and the only voice of the web app (also on phones). Voices that send text to their maker (`localService` is false, e.g. "Google Deutsch" in Chrome) are never used; where only such voices exist, the web app shows no controls for reading aloud.
- **Off by default.** A button at every reply reads it; the switch "Read new replies aloud" is a setting of each device. Help in a crisis is read only on a click. On the PC the pet stays quiet by itself while it is hidden or on another device; on the web only the visible tab speaks.
- **Numbers become words first** (`packages/core/src/speech`): the local voice turns digits into noise.

## Consequences

- The first CI run after an engine update builds it, later ones use the cache.
- Texts are read in the language of the app; a reply in another language sounds wrong.
- The local voice needs a 64 bit CPU with SSE4.2 (since about 2010).
- Not built: the phone apps (Expo), the results of PC tasks, and talking to the pet (speech recognition).
