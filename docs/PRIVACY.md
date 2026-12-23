# What leaves your PC

Stick has no server of his own. He talks straight from your PC to the services you gave a key for. The same table is in the tray under **What leaves this machine**.

| Data | Goes to | When |
| --- | --- | --- |
| Voice audio | ElevenLabs speech-to-text | Every spoken request, only while "Use voice" is on. Never written to disk. |
| Request text, date, profile summary, last turns | Gemma on local Ollama | Every request in local mode. Stays on the machine. |
| File names, folders, dates, snippets, extracted file text | Gemma on local Ollama | When a plan or answer needs them, in local mode. Stays on the machine. |
| Names and values of controls in the app he is operating, window titles, commands and their output | Gemma, local or via Gemini API | Only during a task inside an app, or one that needs a command. Password boxes are never read. |
| The same things as in the Gemini rows here | Groq, OpenRouter or your `BRAIN_URL` | Cloud mode only, only with that key. Free plans may use what you send to improve their models. |
| What the microphone hears while he waits for "hey couch" | Nowhere, Windows checks it on this PC | Only with that switch on. When it thinks it heard the two words, that one sentence goes to ElevenLabs. |
| Request text, date, profile summary, last turns | Gemma via Gemini API | Every request, only in cloud mode. |
| File names, folders, dates, snippets of search candidates | Gemma via Gemini API | Cloud mode only, only with "send file names to the AI" on. |
| Relevant parts of one file's text | Gemma via Gemini API | Cloud mode only, with "send file contents" on, after a one-time notice per session. |
| One screenshot | Gemma | Only when you ask about your screen. Never saved to disk. |
| His reply text | ElevenLabs text-to-speech | Every reply while voice is on. File names only if "speak file names" is on (off by default). |
| Search keywords and the named site | SerpApi | Web find and media search. Never file names, paths or contents. |
| Page URLs | Browserbase | Checking and reading pages. No local files. |
| Taste profile, habit counts, chosen media titles | MongoDB Atlas | Only if `MONGODB_URI` is set. |
| Error traces: step and tool names, durations, error types | Sentry | Only if `SENTRY_DSN` is set. No user text, paths, URLs or device names. |
| Device commands | Devices on your home network only | When you ask. Hosts must be private LAN addresses. |

Never stored in the cloud: file paths, file names, file contents, request text, web addresses, device names, API keys.
