# Stickman agent: implementation plan

Turn the couch app into a small stickman who walks around the desktop, points at things, operates any app by voice, writes code, and gets better from corrections and failures. Open source, bring your own key, or run the model locally.

## What the research says

| Source | What we take from it |
| --- | --- |
| [ChatGPT Skydive](https://techcrunch.com/2026/12/14/openais-skydive-offers-high-speed-voice-controlled-computer-use/) (launched 2026-12-14, closed source, paid plans) | The bar: talk, and it operates the whole desktop. Weak spots reported by [Computerworld](https://www.computerworld.com/article/4261810/chatgpts-new-skydive-computer-control-agent-raises-cost-and-privacy-concerns.html): cost and privacy. |
| [OpenDive](https://github.com/georgesmomo/opendive) (MIT, Linux first) | Loop: observe, ask the model, check the action in code, act, observe again. Numbered elements instead of pixel guesses. A step cap. Its README lists long-term memory as not built. |
| [Clicky](https://github.com/farzaa/clicky) (MIT, macOS) | A companion that flies to the element it is talking about. |
| [Faberdati, "Giving an AI agent hands on Windows"](https://dev.to/faberdati/giving-an-ai-agent-hands-on-windows-three-problems-that-actually-matter-5f62) | Windows can refuse focus: attach to the target thread, then verify the foreground window before typing. Elements go stale: look them up again. |
| [Ribuu, "I built a voice assistant that actually controls Windows"](https://dev.to/ribuuai/i-built-a-voice-assistant-that-actually-controls-windows-lessons-from-building-a-desktop-ai-agent-4666) | Few explicit verbs beat raw shell access. Latency matters more than model size. Trust is the main barrier. |
| [Online skill evolution for computer-use agents](https://arxiv.org/pdf/2609.04869), [Procedural memory under change](https://arxiv.org/pdf/2609.09774) (preprints, read as search summaries only) | A skill library helps only conditionally, and stored procedures go stale. So a learned recipe is a hint, never a macro, and it is dropped once it fails as often as it works. |

## Where we can be better

- **No screen streaming.** He reads the app's accessibility tree as text. A picture is used only when an app exposes nothing useful.
- **He learns.** Working recipes, failures and your corrections are kept in a local file you can read and wipe.
- **He shows his work.** He walks to the button and points before he presses it.
- **Free to run.** Local Gemma, or a free cloud key.

## Architecture

```
voice or text -> planner -> one-shot tools (files, web, media, devices, timers, code.write)
                         -> agent.do (any app)
                              observe: his window as numbered elements
                              decide:  the model returns ONE action as JSON
                              judge:   policy.ts says auto, confirm or refuse
                              act:     behind the user's windows, or in his own hidden browser
                              repeat:  up to 40 steps
                         -> learn.ts: save the recipe or the failure, recall it next time
```

## Safety rules (in code, not in the prompt)

| Action | Default | Full control (tray switch) |
| --- | --- | --- |
| Open an app, click tabs and lists, type in a field, search, scroll | Automatic | Automatic |
| Send, post, submit, install, accept; Enter outside a search box; unnamed buttons; run a command; move a file to the Recycle Bin | One tap on Yes | Automatic |
| Delete for good; send files or secrets out; unlock a door | One tap on Yes | One tap on Yes |
| Buttons that spend money; Enter on a checkout page | One tap on Yes | One tap on Yes |
| Typing into a terminal window | Refused, he uses a command instead | Same rules as a command |
| Password managers | Refused, and nothing in them reaches the brain | One tap before he reads one |
| Password fields, login codes, captchas | The user does it, then he carries on | Same |
| Administrator commands and windows, registry editor | Refused | Refused |

These checks read command text, button names and window titles. They catch the obvious cases; they are not a sandbox. Requests from the watch never get Full control, and the watch cannot schedule an agent job.

A spoken "yes" still never approves anything. `Ctrl+Alt+X`, or saying "stop", halts him.

## Phases

1. **Stickman.** Clean vector figure: walks, points, listens, thinks, talks, sulks, sleeps. No couch, no sitting. A small balloon shows each step; the chat is hidden until the user opens it.
2. **Agent loop.** `agent.do`, element snapshots, verified focus, Store apps such as WhatsApp.
3. **Learning.** Recipes, failure notes, "no, I meant..." and "from now on...".
4. **Full control.** Off by default. Commands run as the normal Windows user through `shell.run`.
5. **Code by voice.** `code.write` makes a new project folder. `code.change` edits what he made before and keeps the previous version. Web pages are tried in a hidden window with the network off; other programs are never run.
6. **Next, not built yet:** any OpenAI-compatible model, wake word, installer, macOS and Linux, plugins or MCP tools.
