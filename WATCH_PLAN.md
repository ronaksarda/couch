# Watch → PC voice control (Couch Remote)

Speak to a Galaxy Watch 7. Something happens on the laptop. Everything runs on the laptop over the home Wi-Fi. No app on the watch, no Kotlin, no Dart, no Android Studio.

## What it is, in one paragraph

App-need (Mr. Couch) already turns text into PC actions: Gemma plans the steps, `policy.ts` decides what is allowed, and the tools run them. This project adds one small web server inside App-need. The watch opens a tiny web page from that server in Samsung Internet. You tap the text box and use the watch keyboard's mic to dictate. The page sends the text plus a secret token to the laptop. App-need runs it exactly as if you had typed it, and sends the reply back to the watch screen.

## Chart

```
 Galaxy Watch 7                         Laptop (fixed IP, same Wi-Fi)
 ─────────────────                      ──────────────────────────────────────────────
 Samsung Internet                       App-need (Electron)
  page: http://<ip>:8787                 ├─ NEW  watch server (node:http, port 8787)
  [ text box ]  ← keyboard mic           │        GET  /         → watch.html
  [ Send ]                               │        POST /cmd      → handleText(text)
     │  POST /cmd                        │        POST /confirm  → workflow.answerConfirm
     │  Authorization: Bearer <token>    │        checks: token, LAN IP only, size, rate
     └──────────── Wi-Fi ─────────────►  ├─ handleText()      main.ts:393 (existing)
                                         ├─ workflow + Gemma  workflow.ts, gemma.ts (existing)
     ◄──── { reply, confirm? } ───────── ├─ policy.ts tiers   T0/T1 auto, T2 confirm, T3 never
  shows reply; Yes/No if confirm         ├─ tools/            app.launch, web.open, media.*, ...
                                         └─ Mr. Couch on screen reacts + speaks (existing)
```

## What already exists (verified in the code)

| Piece | Where |
|---|---|
| Text entry point | `handleText(raw)` in `electron/main.ts:393` |
| Audio entry point (cloud STT today) | `handleAudio(bytes, mime)` in `electron/main.ts:425`, `transcribe()` in `electron/voice.ts:21` (ElevenLabs, not local) |
| Replies | `say(text)` in `electron/main.ts:97` emits to the couch window |
| Safety | `electron/policy.ts`: tool catalog, tiers T0–T3, `judgeStep`, confirm tokens, `ipClass()` for LAN checks |
| Confirm flow | `workflow.answerConfirm(id, yes)` (`main.ts:568`) |
| Tools | `app.launch`, `web.open`, `web.find`, `media.play`, `media.control` (player only), `screen.dim`, `screen.brightness`, `timer.set`, `file.*`, `device.*`, `schedule.*` |

Missing for the demo: **system volume**, **lock PC**, **sleep PC**. `media.control volume` only changes the in-app player, not Windows volume.

## Build prompt (paste into a new chat in this repo)

> You are working in the App-need repo (Electron + TypeScript, "Mr. Couch"). Read `WATCH_PLAN.md` first. Build a "watch remote": a Galaxy Watch 7 opens a web page served by App-need over the LAN, dictates a command with the watch keyboard's mic, and App-need runs it through the existing pipeline. Keep the diff small and reuse the existing code. Do not add dependencies.
>
> 1. **Watch server** in a new file `electron/watch.ts`, started from `app.whenReady()` in `main.ts`. Use `node:http` on `0.0.0.0:8787`. Start it only when the env var `COUCH_WATCH_TOKEN` is set (16+ chars); otherwise log one line and do nothing.
>    - Reject any client whose IP is not loopback or private (reuse `ipClass()` from `policy.ts`).
>    - `GET /` serves a single static `watch.html` (no token needed to load the page).
>    - `POST /cmd` with JSON `{ text }` and `Authorization: Bearer <token>`. Compare the token with `crypto.timingSafeEqual`. Cap the body at 2 KB and the text at 300 chars. Allow one request in flight; return 429 if busy. Rate limit to 10 per minute.
>    - Call the existing `handleText(text)`. Capture every `say()` line produced during that request (add a small per-request collector in `main.ts`; do not change `say`'s behavior for the couch window). Respond `{ reply: string[], confirm?: { id, summary } }`. Time out after 45 s with `{ reply: ["Still working, check the PC."] }`.
>    - When the workflow asks for a confirm during a watch request, include it in the response. `POST /confirm` with `{ id, yes }` calls `workflow.answerConfirm(id, yes)` and returns the follow-up `say()` lines.
>    - Log only status codes and timings, never the command text or the token.
> 2. **`watch.html`**: one file, inline CSS and JS, sized for a 432×432 round screen (big text, centered, padding for the round edge). A text input, a Send button, a reply area, and Yes/No buttons that appear only for a confirm. On first load, ask for the token once and keep it in `localStorage`. Disable Send while a request is in flight. Show clear errors: "Wrong token", "PC busy", "Can't reach PC".
> 3. **New tools** in the catalog in `policy.ts` with strict zod schemas and matching runners in `electron/tools/`:
>    - `system.volume` `{ action: 'up' | 'down' | 'mute' }`, tier T1. Send the media keys from PowerShell (`[char]175`/`174`/`173` via `WScript.Shell.SendKeys`).
>    - `system.lock` `{}`, tier T1: `rundll32.exe user32.dll,LockWorkStation`.
>    - `system.sleep` `{}`, tier T2 (needs confirm).
>    - Update Gemma's tool list and prompt so it can pick these tools.
> 4. **Tests** (vitest): token check, non-LAN IP rejected, body too big, busy returns 429, and tier assignments for the three new tools.
> 5. **Docs**: add a "Watch remote" section to the README with setup steps: set the token, allow the Windows Firewall prompt for **Private networks only**, open `http://<laptop-ip>:8787` on the watch, and bookmark it. Link to `WATCH_PLAN.md`.
>
> Done means: `npm run typecheck` and `npm test` pass, and `curl -X POST http://localhost:8787/cmd -H "Authorization: Bearer $COUCH_WATCH_TOKEN" -H "Content-Type: application/json" -d '{"text":"open youtube"}'` opens YouTube and returns a reply.

## Edge cases

**Network**
- The watch is on mobile data or Bluetooth through the phone, not the same Wi-Fi. The page won't load, so show "Can't reach PC".
- **Campus or office Wi-Fi often blocks device-to-device traffic (client isolation).** Demo on your own phone hotspot or home router.
- Windows marks the Wi-Fi as a "Public" network and the firewall blocks port 8787. Set it to Private and allow the app on Private only.
- The laptop sleeps, or App-need is not running. The watch just times out, so the error message must say "Can't reach PC".
- The laptop IP changes after a router reboot. You say it is fixed; if not, set a DHCP reservation on the router.

**Security**
- The traffic is plain HTTP, so anyone sniffing the same Wi-Fi could see the token. That is acceptable on home Wi-Fi, but not on public Wi-Fi. Upgrading to HTTPS is a listed improvement.
- Someone else on the Wi-Fi sends commands. Defenses: token, LAN-only check, rate limit, and the policy tiers (T2 needs confirm, T3 is never implemented).
- Dictated text says something dangerous ("delete my files", "email my boss"). `policy.ts` already refuses or asks for confirm; never bypass it for watch requests.
- The token leaks into logs. Never log the text or the headers.

**Voice and input**
- The keyboard mishears ("open you tube", "lock the PC" heard as "look the PC"). Gemma usually copes; the reply on the watch shows what it understood.
- Empty text or noise. `isNoise()` already handles it, and the reply is "huh".
- Double tap on Send. Disable the button while a request is in flight, and the server returns 429.
- The watch keyboard's voice typing likely goes through Google or Samsung servers. It is not fully local until the Whisper upgrade is done.

**App behavior**
- Gemma is slow on Intel Iris Xe (CPU only). The watch browser may give up, so use the 45 s server timeout and say "Still working, check the PC."
- A command comes from the watch while you also typed on the laptop. One request in flight, so return 429 "PC busy".
- A confirm arrives and you never answer it. Confirms already expire in `policy.ts`, so the watch shows "Expired, say it again".
- Long replies on a tiny round screen. Show the first 3 lines; the full answer is already on the laptop's card.
- An onboarding question is open (`onboarding.answer`). The watch text gets eaten as an answer. Show the couch's reply so the user sees why.
- A "quit" command from the watch closes App-need, and the watch can't reopen it. Consider blocking quit from the watch.
- Voice output is on, so the laptop speaks the reply out loud too. Fine for the demo.

## What to improve in another chat (after the demo works)

1. **Fully local speech**: the page records audio with `MediaRecorder` and posts it to `/audio`; swap `transcribe()` to a local whisper.cpp server. Needs HTTPS (a self-signed cert the watch trusts), because browsers only allow the mic on secure pages. Untested on the watch browser: try it once, and drop it if it fails.
2. **Pairing by QR code**: App-need shows a QR code with the URL and token. Scan it on the phone and send it to the watch. No typing the token on a tiny keyboard.
3. **Push replies** with Server-Sent Events, so slow tasks report back when done instead of timing out.
4. **Watch tile or shortcut** to open the bookmark in one tap.
5. **HTTPS everywhere** so the token can't be sniffed.
6. **Command history** on the page; tap to repeat.
7. **Native watch app** later, only if you want: mic button, haptics, no browser. That is the Kotlin/Flutter route, and the server stays the same.

## 3-day schedule

- **Day 1**: Build prompt steps 1, 2 and 4. Test with `curl`, then the laptop browser, then the watch.
- **Day 2**: Step 3 (volume, lock, sleep). Check the edge cases above on the real watch. Try improvement 1 for one hour max.
- **Day 3**: README, demo video (watch close-up plus screen recording side by side), and practice the interview story below.

## Interview story (60 seconds)

"The watch is a thin client: just a browser and the voice keyboard, so there's nothing to install on it. The laptop runs a small HTTP server on the LAN with a bearer token and a private-IP check. The text goes into the same pipeline the desktop app uses: a local LLM, Gemma, plans tool calls, and a policy engine decides each one. Read-only and reversible actions run right away, actions that change data need a yes on the watch, and dangerous ones don't exist at all. I used AI to help write the code; I designed the system and the safety model, and I can walk you through every piece."

## Sources

- Samsung Internet on Wear OS (Play Store, keyboard, updates): https://sammobile.com/news/browse-the-web-on-wear-os-galaxy-smartwatch
- Galaxy Watch 7 on Wear OS 6 / One UI 8 Watch: https://9to5google.com/2025/10/14/samsung-one-ui-8-galaxy-watch-7-rollout/
- Wear OS Wi-Fi debugging (only needed for a native app later): https://developer.android.com/training/wearables/get-started/debug-wifi?hl=en
- Home Assistant Assist on Wear OS (backup route): https://www.home-assistant.io/docs/assist/android
- Local Whisper voice pipeline (Home Assistant): https://www.home-assistant.io/voice_control/voice_remote_local_assistant/
- Flutter on Wear OS (native-app route, not used): https://verygood.ventures/blog/building-wear-os-apps-with-flutter-a-very-good-guide
- AutoWear broken on Galaxy watches after One UI 5 (why Tasker was skipped): https://groups.google.com/g/tasker/c/kdG4nUsGERM?pli=1
