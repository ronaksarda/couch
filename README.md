<div align="center">

<img src="screenshots/stick.png" alt="Stick, a small stickman, next to comic speech balloons that show each step he takes" width="720" />

# Stick

**A small stickman who lives on your Windows desktop and works it for you.**

Talk or type. He opens apps, clicks, writes, searches and codes, in the background, while you keep using your PC.

[![test](https://github.com/ronaksarda/couch/actions/workflows/test.yml/badge.svg)](https://github.com/ronaksarda/couch/actions/workflows/test.yml) ![Windows 10 and 11](https://img.shields.io/badge/Windows-10_|_11-1d1b19?style=flat-square) [![License: MIT](https://img.shields.io/badge/license-MIT-1d1b19?style=flat-square)](LICENSE)

[Install](#install) · [What to say](#what-to-say) · [Safety](#is-it-safe) · [Privacy](docs/PRIVACY.md) · [Contribute](CONTRIBUTING.md)

</div>

> [!NOTE]
> Early version. It works, and it still makes mistakes. Start with small tasks and leave **Full control** off until you trust him.

## Why

Most AI assistants answer. Stick does the task. He is free, open source, and has no account and no server: you bring your own AI key, or run the AI on your own PC.

## Install

**1. Get him**

Download `Stick-Setup.exe` from [Releases](https://github.com/ronaksarda/couch/releases/latest) and run it. The installer is not signed yet, so Windows shows "Windows protected your PC". Click **More info**, then **Run anyway**. If you prefer not to, [run him from source](#run-from-source).

**2. Give him a brain**

Setup asks for this on the first start. Pick one:

| Brain | Cost | Good to know |
| --- | --- | --- |
| [Gemini key](https://aistudio.google.com/apikey) | Free plan | Easiest and fast. The free plan can run full on a busy day. |
| [Groq](https://console.groq.com/keys) or [OpenRouter](https://openrouter.ai/settings/keys) key | Free plan | Add one next to Gemini and he shares the work between them. |
| [Ollama](https://ollama.com/download) | Free | The AI runs on your PC (about 3 GB). Private, but slower. |

**3. Say something**

Click him, or press `Ctrl+Alt+Space`, and talk. Or open the chat with 💬 and type.

**Optional extras**, all in setup. Without a key, that one feature is off and the rest works.

| Key | Adds |
| --- | --- |
| [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) | Talking to him, and his voice |
| [SerpApi](https://serpapi.com/manage-api-key) | Web and YouTube search |
| [Browserbase](https://www.browserbase.com/settings) | Checking and reading web pages in the cloud |
| [MongoDB](https://www.mongodb.com/atlas) (`.env` only) | Your taste profile, kept after a restart |

## What to say

| You say | He does |
| --- | --- |
| "Text Mom on WhatsApp that I'll be late." | Opens WhatsApp, finds Mom, types it, sends it. |
| "Mail Priya that the slides are late." | Writes the mail and opens it in Gmail. You press Send. |
| "Open Calculator and work out 12 times 34." | Does it in the app and tells you 408. |
| "Where do I change my wallpaper? Show me." | Opens the right page and points at the setting. |
| "Find the lease from last month." | Searches inside your files, not only their names. |
| "Make me a snake game." | Writes it, tries it out, fixes it, opens it. |
| "What's the weather in Tokyo?" | Looks it up and answers. |
| "Every weekday at 9, open Spotify and play lo-fi." | Schedules it. He must be running then. |
| "From now on, open links in Edge." | Remembers the rule. |
| "Stop", or `Ctrl+Alt+X` | Stops at once. |

**Good to know**

- **"Hey couch"** wakes him without a click. Turn it on in the tray. Windows listens for those words on your PC, and nothing goes online before it thinks it heard them.
- **🔊** next to him mutes his voice. He keeps working.
- **Drag him** anywhere. Throw him and he crawls back.
- **Names he gets wrong** go in the tray under **Names I should get right...**
- Everything he learned is in the tray under **What I learned**. **Forget me** deletes it.

More: [smart home](docs/DEVICES.md) · [control him from a watch](docs/WATCH.md)

## Is it safe?

The AI suggests a step. Plain code in [`electron/policy.ts`](electron/policy.ts) decides if it may happen.

| | Default | Full control on |
| --- | --- | --- |
| Open apps, click, type, search | does it | does it |
| Send, submit, install, run a command, recycle a file | asks | **does it** |
| Delete for good, spend money, restart the PC, unlock a door | asks | asks |
| Type a password, a login code, or "are you human" | you do | you do |
| Administrator commands, registry editor | never | never |

- "Yes" is always a tap. A video in the background can say "yes" too.
- He works behind your windows and does not take your mouse. A few old apps need the front for a moment, and he waits until you are not typing.

> [!WARNING]
> With Full control on, a harmful web page or message could try to trick him into running something. The rules catch the obvious cases. They are not a sandbox. Read [SECURITY.md](SECURITY.md).

**Your data:** nothing goes to the makers of Stick. What you ask goes to the AI service you chose, and free plans may use it to improve their models. The full list: [docs/PRIVACY.md](docs/PRIVACY.md).

## How he works

```mermaid
graph LR
    A[You talk or type] --> B[AI plans the steps]
    B --> C{Rules in code}
    C -->|allowed| D[He does one step]
    C -->|needs your OK| E[You tap Yes]
    C -->|never| F[He says no]
    E --> D
    D --> G[He looks at the result]
    G -->|not finished| B
    G -->|finished| H[He tells you]
```

He reads a window as a list of buttons and fields, the way a screen reader does. A screenshot is used only when an app shows no such list, or when you ask about your screen. Websites open in his own hidden browser. For your mail or orders he uses your real one.

## What he can't do yet

- Windows only.
- Apps that draw their own controls, such as many games, are slow and less exact.
- Windows opened "as administrator" are out of reach, on purpose.
- He has not been tested on several monitors or with a screen reader.
- No automatic updates. Download the new version yourself.

What comes next: [docs/PRODUCTION_PLAN.md](docs/PRODUCTION_PLAN.md).

## Run from source

You need Windows and [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/ronaksarda/couch
cd couch
npm ci
npm start
```

You can type keys in setup, or copy `.env.example` to `.env` and fill them in there. `.env` is never committed.

| Command | Does |
| --- | --- |
| `npm start` | Builds and starts him |
| `npm run dev` | Same, with live reload of the pages |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the types |
| `npm run installer` | Makes `release/Stick-Setup.exe` |

| Folder | What is in it |
| --- | --- |
| `electron/` | The app: planning, rules, voice, memory |
| `electron/tools/` | Everything he can do |
| `electron/devices/` | Smart home |
| `src/` | The stickman, his chat, setup |
| `site/` | The download page |
| `test/` | Tests |

New to code? [learn.md](learn.md) explains TypeScript, Electron and this project from zero. Want to help? [CONTRIBUTING.md](CONTRIBUTING.md).

## Built with

[Electron](https://www.electronjs.org), [Gemma and Gemini](https://ai.google.dev), [Mastra](https://mastra.ai), [ElevenLabs](https://elevenlabs.io), [SerpApi](https://serpapi.com), [Browserbase](https://www.browserbase.com), [MongoDB](https://www.mongodb.com) and [Sentry](https://sentry.io).

The app was first called Couch, so the repo, the data folder and "hey couch" still use that name.

## License

[MIT](LICENSE). Use it, change it, share it.
