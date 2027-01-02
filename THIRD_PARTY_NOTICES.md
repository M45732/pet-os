# Third-party notices

Components copied or adapted from third-party projects (not ordinary package dependencies, which are listed in lockfiles).

| Component                                                  | Source                            | Commit  | Licence | Adapted                                          |
| ---------------------------------------------------------- | --------------------------------- | ------- | ------- | ------------------------------------------------ |
| Pocket TTS 4.0.2, engine and two settings files (ADR 0040) | github.com/kyutai-labs/pocket-tts | 5d508ed | MIT     | settings files: paths replaced, comments removed |

The Windows installer contains the Pocket TTS engine, built unchanged. Not included, but downloaded by the app when the user asks for it:

| Component                                                                                        | Source                                                 | Revision | Licence   |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | -------- | --------- |
| Pocket TTS models (German, English) by Kyutai                                                    | huggingface.co/kyutai/pocket-tts-without-voice-cloning | 0fc1853  | CC BY 4.0 |
| Voices caro_davy, peter_yearsley (Voice-Zero), marius (Unmute voice donations), estelle (Kyutai) | huggingface.co/kyutai/tts-voices                       | –        | CC0       |
