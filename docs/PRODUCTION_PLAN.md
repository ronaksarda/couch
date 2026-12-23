# Plan: from demo to something people can rely on

Written 23 December 2026, after an audit of the whole app by three reviewers and a look at the real failures on the owner's PC.
Order: what hurts most comes first. A box is ticked only when it is built and checked.

## What was wrong

| What the user sees | Cause found |
| --- | --- |
| The mouse and the PC lag while Stick runs | Electron's `setIgnoreMouseEvents(true, { forward: true })` puts a hook on every mouse move of the whole PC. Whenever Stick is busy, the mouse waits for him. |
| Cannot switch windows or open a tab, also after closing Stick | The main cause, reproduced on a test window: Stick puts the app he works in behind your front window. When that front window was an always-on-top one, such as Stick himself after a click on him, Windows made the app always-on-top too, for good. It then covered everything. Also: windows the *user* opened were pushed back, an app stayed invisible when his helper was killed half way, and a Windows lock stopped programs from coming forward. |
| Every request after a slow one fails | The helper that was stopped for being too slow also cancelled the request of the helper that replaced it. |
| Lag with Stick closed | Not Stick: little free memory, and a cloud backup program copying build files. Keep the project outside a synced folder. |
| He repeats what I said | The brain wrote a line about the request before doing anything, and that line was spoken as the result. |
| He answers wrongly | The same line could be a guess, made before the file or page was read. |
| "Play music on YouTube Music" does nothing | He opened the page in his own hidden, silent browser. |
| "I kept missing" in WhatsApp | Most likely (not reproduced): search results move while he decides. The row he chose had another number by then. |

## Step 1: never get in the way of the user

- [x] No mouse hook. Ask Windows for the mouse position 15 times a second instead.
- [x] Clicking him never takes the keyboard. He is not in Alt+Tab.
- [x] A window the user opened or switched to is never touched.
- [x] He takes the front only when mouse and keyboard have been still for a moment.
- [x] A window he made invisible comes back at once when the user goes there, and is repaired after a crash.
- [x] He never closes a browser window.
- [ ] Use it for a day on the real desktop. So far this was tested on hidden test windows only.

## Step 2: do the job, say little

- [x] After a task: the result, or "Done." Never the request again. No spoken progress.
- [x] Never speak an answer that was written before the work was done.
- [x] Music and video go to a player the user can hear.
- [x] When a list moved, find the same row again instead of failing.
- [x] When he gets stuck, say on what.
- [x] Understand requests in any language, also mixed.
- [x] "Sorry, open Spotify", "remember to call Mom at 6" and similar are requests, not small talk.

## Step 3: safe with Full control on

- [x] One tap before: delete forever, empty the bin, restart, reset, and commands that upload or mirror-delete.
- [x] One tap before opening a long web address nobody asked for: it can carry data out.
- [x] A damaged settings or memory file loses one value, not everything, and never stops the start.
- [x] Packages with known security holes updated. Seven warnings stay: two high ones in `node-ssdp`, which only runs when "look for real devices" is on, the others in the error-reporting package. Neither has a safe update yet.

## Step 3b: found in the live run on 23 December 2026

- [x] Several AI keys share the work, and he stays under each free limit (`electron/lanes.ts`).
- [x] "Hey couch" (`electron/wake.ts`), off by default. It caught 6 of 8 test recordings and ignored 4 of 4 sentences that were not for him. Not tested with a real voice in a real room.
- [x] "Open Calculator and work out 12 times 34" stopped at the open Calculator and said "Done". Now he does the job and looks before he says so.
- [x] A finished window no longer jumps in front while the user is typing.
- [ ] A second AI key. On that day every free Gemini model was full or overloaded, and one plan took 38 seconds.

## Step 4: ready for other people (next, needs decisions)

- [x] Automatic checks on GitHub for every change (`.github/workflows/test.yml`, runs after the next push).
- [ ] An installer (electron-builder). Without a paid certificate Windows shows a warning to everyone who installs it.
- [ ] Automatic updates, which need the installer first.
- [ ] A test on a clean Windows PC, with several monitors and with a screen reader.
- [ ] 20 everyday tasks as a fixed test, run before each release. Release when 18 of 20 work. Today nobody knows this number.
- [ ] Watch remote over HTTPS only. Today it is plain HTTP in the home network.

## Not planned

- Admin commands, solving "are you human" checks, typing passwords.
- Watching the screen as a video, like Skydive. It needs a paid model and takes over the mouse.
