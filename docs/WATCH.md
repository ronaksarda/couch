# Watch remote

Talk to him from a smartwatch (built for a Galaxy Watch 7). The watch opens a small page from Stick over your home Wi-Fi and you dictate with the watch keyboard's mic. The text goes through the same brain and the same safety rules as typed text. Design and edge cases: [WATCH_PLAN.md](../WATCH_PLAN.md).

1. Add a secret token of 16 or more characters to `.env`, then restart Stick:
   ```
   COUCH_WATCH_TOKEN=pick-a-long-random-string
   ```
2. When Windows Firewall asks, allow Stick on **Private networks only**. Your Wi-Fi must be set to Private in Windows.
3. Find the laptop's IP address (`ipconfig`, the IPv4 address of your Wi-Fi adapter).
4. On the watch, open Samsung Internet and go to `http://<laptop-ip>:8787`. Stick shows a 4-digit code on the PC. Type it on the watch once; the page remembers it. Bookmark the page.
5. Tap the text box, tap the keyboard's mic, say "open youtube", "volume up" or "lock the PC", then send.

Optional, for the page's own **Talk** button: open `https://<laptop-ip>:8788` instead. Stick made its own certificate, so the browser warns once (tap Advanced, then proceed; some watch browsers don't allow this). The Talk button uses the same speech-to-text as he does (ElevenLabs), and only when "Use voice" is on.

The watch and the laptop must be on the same Wi-Fi. Campus and office Wi-Fi often block device-to-device traffic: use your home router or a phone hotspot. Port 8787 is plain HTTP, so use it only on a network you trust. Anything that changes data still asks Yes or No on the watch, and he refuses to quit from the watch.
