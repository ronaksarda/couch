# Use him from a Samsung watch

Made for a Galaxy Watch 7. You don't install anything on the watch. It opens a small page that comes from your PC.

## Set it up once

1. On the PC, make up a secret of 16 or more letters and numbers. Put it in the `.env` file, then restart Stick:
   ```
   COUCH_WATCH_TOKEN=your-long-secret-here
   ```
   If you used the installer, the file is `%APPDATA%\couch\.env`.
2. Windows asks if Stick may use the network. Allow it. If you say no, the watch can't reach the PC.
3. Find the address of your PC: open a command window, type `ipconfig`, and look for **IPv4 Address**. It looks like `192.168.1.20`.
4. On the watch, open **Samsung Internet** and go to `http://` + that address + `:8787`, for example `http://192.168.1.20:8787`.
5. The PC shows a code of 4 digits. Type it on the watch. The watch remembers it. Bookmark the page.

## Use it

Tap the text box, tap the microphone on the watch keyboard, say "open YouTube" or "lock the PC", and send. The small buttons do common things with one tap. When he needs your OK, the watch shows Yes and No.

## If it does not connect

- The watch and the PC must be on the same Wi-Fi. Not Bluetooth, not mobile data.
- Stick must be running, and the PC must be awake.
- The address of your PC can change after a router restart. Look it up again.
- School and office Wi-Fi often block this. Use your home Wi-Fi or a phone hotspot.
- "PC busy" means he is still working, or you tapped more than 30 times in a minute.

## Good to know

- Full control does not count for the watch. He always asks there.
- The page is not encrypted. Use it only on a Wi-Fi you trust.
- The big **Talk** button works only on `https://` + the address + `:8788`. The browser warns you once, because Stick made the certificate himself. Some watches refuse it. The microphone on the keyboard works either way.
