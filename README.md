<div align="center">

<img src="screenshots/stick.png" alt="Stick, a small stickman, next to speech balloons that show what he is doing" width="720" />

# Stickman

**A little stickman on your Windows desktop. You tell him what to do, and he does it on your PC.**

[Website](https://ronaksarda.github.io/stickman/) · [Download](https://github.com/ronaksarda/stickman/releases) · Free and open source

</div>

## What is it?

You talk to him or type. He opens the app, clicks the buttons, writes the text, and tells you when he is done. He works behind your windows, so you can keep using your PC.

It is like OpenAI's Skydive, but free, open, and yours to change. You bring your own AI key, or you run the AI on your own PC. The app calls him **Stick**.

It is an early version made by one person. It works, and it also gets things wrong. Start with small things.

## What he can do

- Open apps, click, type and scroll for you
- Write and send a message, for example on WhatsApp
- Write an email and open it in Gmail, ready for you to send
- Find a file by what is written in it
- Look something up on the web and tell you the answer
- Show you where a setting is
- Make a small game or program, and change it later
- Play music and videos, set timers, take notes, dim the screen
- Do something every day at a set time, while he is running
- Turn smart lights and plugs on and off at home ([how](docs/DEVICES.md))
- Take orders from a Samsung watch ([how](docs/WATCH.md))
- Remember what you corrected

Things you can try:

> "Open Calculator and work out 12 times 34."
>
> "Text Mom on WhatsApp that I'll be late."
>
> "Where do I change my wallpaper? Show me."
>
> "Every weekday at 9, open Spotify."

## What he can't do

- Work on Mac or Linux
- Type your passwords or login codes. You do that part.
- Do anything that needs administrator rights
- Work well in games, or in apps that draw their own buttons
- Control windows that were opened as administrator
- Work without an AI. He needs a key, or a PC that can run one.

## What is still missing

- **He makes mistakes.** In our last test, 4 of 5 tasks worked the first time. We have not tested hundreds of tasks yet.
- **He can be slow.** Simple things take a second or two. Working inside an app took about 16 seconds in our test. When the free AI is busy, it can take longer.
- **Free AI keys run out.** They have a daily limit. You can add more than one key, and he shares the work between them.
- **Windows shows a warning when you install him.** Removing it costs money for a certificate.
- **No automatic updates.** You download the new version yourself.
- **Not tested** with several screens or with a screen reader.
- **"Hey couch"** wakes him up without a click, but he misses it when you say it fast. It is off until you turn it on. (Couch was his first name.)

## Try it

1. Download `Stick-Setup.exe` from [Releases](https://github.com/ronaksarda/stickman/releases) and open it. Windows warns you: click **More info**, then **Run anyway**.
2. Give him an AI. The easiest way is a free [Gemini key](https://aistudio.google.com/apikey). He opens a window for it the first time.
3. Click the speech balloon next to him and type what you want.

**Where do the keys go?** Right-click his icon near the clock, then **AI keys and setup...**. Every key has a link to get one. Paste it and press **Save keys**. They stay on your PC. Everyone uses their own keys.

**Want more?** These keys are optional, and all have a free plan:

| Add a key from | And you get |
| --- | --- |
| [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) | Talking to him, and his voice |
| [Groq](https://console.groq.com/keys) or [OpenRouter](https://openrouter.ai/settings/keys) | A second AI for when the first one is full |
| [SerpApi](https://serpapi.com/manage-api-key) | Searching the web and YouTube |
| [Browserbase](https://www.browserbase.com/settings) | Reading web pages for you |

Do you want everything to stay on your PC? Use [Ollama](https://ollama.com/download) as the AI. It is slower, and it downloads about 3 GB.

## Is it safe?

He asks you first before he sends something, installs something, runs a command or puts a file in the bin. You answer by tapping **Yes**.

You can turn that off with **Full control**. Then he just does it. Even then he still asks before he deletes something for good or spends money.

**Please know this:** with Full control on, a bad website or message could trick him into doing something you don't want. We block the obvious tricks, not every trick. If you are not sure, leave it off. More in [SECURITY.md](SECURITY.md).

**Your data:** we have no server and we get nothing. What you ask goes to the AI you picked. Free AI plans may use it to improve their AI. [The full list](docs/PRIVACY.md).

## Change him

The code is yours to use, change and share. You need Windows and [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/ronaksarda/stickman
cd stickman
npm ci
npm start
```

New to code? [learn.md](learn.md) explains the project from zero. Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md). What comes next is in [the plan](docs/PRODUCTION_PLAN.md).

## License

[MIT](LICENSE). Free for everyone, also for business.
