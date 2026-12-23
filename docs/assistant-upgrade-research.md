# Mr. Couch Assistant Upgrade Research

Primary-source findings for upgrading **Mr. Couch** (Windows, Electron 45, Node.js, TypeScript) with minimal dependencies.

---

## 1. Windows Cursor, Click, Keyboard & Window/Tab Control

### Option Comparison

| Approach | Toolchain / Deps | Pros | Cons / Gotchas |
| :--- | :--- | :--- | :--- |
| **PowerShell + Win32 P/Invoke (`user32.dll`)** | **Zero new deps** (Couch already spawns `powershell.exe -NoProfile -NonInteractive` in `electron/tools/local.ts` & `electron/watch.ts`) | Built into Windows; full access to `SendInput`, `SetCursorPos`, `EnumWindows`, `SetForegroundWindow`, `GetDpiForWindow`. | Cold-start ~150–300 ms per `powershell.exe` spawn (mitigate with a persistent stdin-piped PowerShell worker). `SetForegroundWindow` is subject to Windows focus-stealing locks. |
| **PowerShell + Windows UI Automation (`System.Windows.Automation`)** | **Zero new deps** (`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes`) | Structural control discovery (`ControlType`, `NameProperty`) and direct invocation (`InvokePattern`, `ValuePattern`) without fragile pixel coordinates. | Tree searches (`TreeScope.Descendants`) on `RootElement` can be slow; Electron/Chromium apps may require accessibility enabled or expose limited trees. |
| **`playwright-core` CDP (`chromium.connectOverCDP`)** | **Already in `package.json`** (`^1.64.1`) | High-level tab listing, URL/DOM/click/type control across open Chromium/Edge tabs (`defaultContext.pages()`). | Target browser must be launched with `--remote-debugging-port=9222` (separate `--user-data-dir` if main profile is already open). `browser.close()` disconnects only. |
| **`@nut-tree-fork/nut-js`** | Native C++ (`libnut` via `cmake-js` + N-API) | Cross-platform JS API for mouse/keyboard. | Requires `electron-rebuild` + Visual Studio C++ Build Tools + Python on Windows to match Electron's `NODE_MODULE_VERSION` ABI. |
| **`robotjs`** | Native C++ (`node-gyp` + `nan`) | Simple JS API. | Stalled upstream maintenance; prebuilts rarely match modern Electron (v45); fragile `node-gyp` + VS C++ toolchain requirement on Windows. |

**Recommendation (Ponytail / Minimal-Dependency):**
1. **Desktop mouse/keyboard/window control:** Use a **persistent `powershell.exe` child process** (or one-shot `execFile`) with `Add-Type` P/Invoke to `user32.dll` (`SendInput`, `SetCursorPos`, `EnumWindows`, `SetForegroundWindow`) + `System.Windows.Automation` for named UI controls. Zero native C++ build toolchains.
2. **Browser tab/page control:** Reuse the already-installed **`playwright-core`** via `chromium.connectOverCDP('http://localhost:9222')` when a debug-enabled Chrome/Edge instance is available, falling back to Win32 `EnumWindows` + `SendInput` (`Ctrl+Tab`, `Ctrl+L`, etc.).

### Win32 API & Focus Gotchas (Microsoft Learn)
- **`SendInput` vs `mouse_event` / `keybd_event`:** Microsoft Learn explicitly marks `mouse_event` and `keybd_event` as **superseded**—use `SendInput` (`INPUT` struct with `MOUSEINPUT` / `KEYBDINPUT`), which injects atomic input blocks, respects UIPI, and reports errors via `GetLastError()`.
- **`MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK`:** `SendInput` absolute coordinates use a **`0..65535`** normalized integer range. Without `MOUSEEVENTF_VIRTUALDESK`, `(0..65535)` maps only to the primary monitor; with `MOUSEEVENTF_VIRTUALDESK`, it maps across the entire virtual desktop (`SM_XVIRTUALSCREEN`, `SM_YVIRTUALSCREEN`, `SM_CXVIRTUALSCREEN`, `SM_CYVIRTUALSCREEN`).
- **`SetForegroundWindow` restrictions:** Windows blocks background processes from stealing focus (flashing the taskbar instead) unless the calling process is the foreground process, received the most recent input event, was spawned by the foreground process, or the foreground lock timeout (`SPI_GETFOREGROUNDLOCKTIMEOUT`) has expired, and `LockSetForegroundWindow` is not active.

### Windows DPI Scaling Gotchas
- **Electron `screen` coordinates are DIPs:** `screen.getAllDisplays()`, `display.bounds`, and `couchBounds()` return **Device-Independent Pixels (DIPs)**, while Win32 `SetCursorPos` and `SendInput` operate in **physical screen pixels** when the process is DPI-aware.
- **Per-Monitor DPI Awareness in PowerShell:** Without DPI awareness, Windows virtualizes `user32.dll` coordinates for `powershell.exe` (typically assuming 96 DPI / 100% scaling), causing clicks to miss on 125%/150%/200% displays. Call `SetProcessDpiAwarenessContext(new IntPtr(-4))` (`DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2`) once at PowerShell worker startup before any window/coordinate calls (preferred over legacy `SetProcessDPIAware()`). Use `GetDpiForWindow(hwnd)` when computing per-window offsets.
- **Mixed-DPI multi-monitor conversion:** Do **not** multiply global `display.bounds.x * display.scaleFactor` manually across heterogeneous monitors; instead use Electron's **`screen.dipToScreenPoint({ x, y })`** (Windows/Linux) to convert global DIPs to exact physical screen pixels.

---

## 2. Vision-Grounded Cursor Targeting (Gemini / Gemma 4)

### Coordinate Convention (Google Gemini API & Gemma 4)
- **Normalized `0..1000` integer grid**, origin **`(0, 0)` at top-left**, regardless of image resolution or aspect ratio.
- **Y-first ordering (critical):**
  - 2D bounding boxes: **`[ymin, xmin, ymax, xmax]`**
  - Pointing / click targets: **`[y, x]`**
- Gemma 4 multimodal models (`gemma-4-E2B-it` and larger variants) use the same `[ymin, xmin, ymax, xmax]` / `[y, x]` `0..1000` convention.

### Mapping `electron/tools/screen.ts` Screenshots to Physical Clicks
Currently `electron/tools/screen.ts` captures via:
```ts
const d = screen.getDisplayMatching(couchBounds());
const scale = Math.min(1, 1280 / (d.size.width * d.scaleFactor));
const size = {
  width: Math.round(d.size.width * d.scaleFactor * scale),
  height: Math.round(d.size.height * d.scaleFactor * scale),
};
const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
```
Because the captured `thumbnail` preserves the display's aspect ratio and represents the entire display `d`:
1. **Normalize point from model output** (either `[y, x]` directly, or box center `y = (ymin + ymax) / 2`, `x = (xmin + xmax) / 2`):
   - `dipX = (x / 1000) * d.size.width`
   - `dipY = (y / 1000) * d.size.height`
   *(Notice the `1280` upload cap cancels out because Gemini/Gemma normalize to `0..1000` relative to the full display image!)*
2. **Offset to global DIPs:**
   - `globalDip = { x: Math.round(d.bounds.x + dipX), y: Math.round(d.bounds.y + dipY) }`
3. **Convert to physical pixels via Electron `screen`:**
   - `phys = screen.dipToScreenPoint(globalDip)`
4. **Execute click in DPI-aware PowerShell (`DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2`):**
   - Either `SetCursorPos(phys.x, phys.y)` + `SendInput` (`MOUSEEVENTF_LEFTDOWN`, `MOUSEEVENTF_LEFTUP`), or `SendInput` with `MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK` scaled to `0..65535` over `SM_XVIRTUALSCREEN/Y/CX/CY`.

---

## 3. Safe Code/Workspace Assistance & Watch Remote Integration

### Fitting Under `electron/policy.ts` (Tier 0 / 1 / 2 / 3)
`policy.ts` enforces:
- **T0 (auto, read-only)**, **T1 (auto, reversible)**, **T2 (confirm sheet, 60s single-use `PendingConfirm` with `fingerprint`)**, **T3 (never implemented)**.
- Model never passes raw paths/URLs (`NO_LOCATION` in `gemma.ts`, `Ref` `$prev` / `r1..r9` + `guardPath` in `policy.ts`).

Recommended mapping for new capabilities:
- **Workspace / Code Read & Search (T0):**
  - `code.search` / `code.read` (or extending `file.search` / `file.read`): T0, scoped to an explicit configured workspace root via `guardPath(p, [workspaceRoot])`. Keeps `DENY_SEGMENTS` (`.ssh`, `.git`, `node_modules`, `.env`, etc.) enforced automatically.
- **Vision-Grounded Cursor & Window Control (T1 / T2):**
  - `window.list` / `window.focus` (non-destructive): **T1** (auto), restricted to visible top-level windows (`EnumWindows`).
  - `screen.click` / `screen.type`: **T2 (confirm)** by default—show the target preview image with a crosshair overlay on the confirm sheet (`prepare()` stores shot + computed `{ phys.x, phys.y }` keyed by `requestId`, `fingerprint` hashes target coords + active window title so `takeConfirm()` rejects if focus/target changed).
  - Keep arbitrary `shell`, `delete`, `keylog`, `install`, `registry` in **`T3`** (`policy.ts` line 144). If a narrow test/build runner is ever added (e.g. `code.check`), restrict it to a fixed allowlist of non-arbitrary scripts (e.g. `npm test` / `npm run typecheck` inside `workspaceRoot`) as **T2**—never raw shell strings.

### Watch Remote Integration (`electron/watch.ts`)
- `watch.ts` already routes `/cmd` (`Cmd` max 300 chars) and `/audio` through `d.run(text)` / `d.hear(...)`, enforces `lanOnly`, `tokenOk`, `PER_MIN = 10` rate limiting, and single `inFlight` locking.
- **Confirm flow:** Any T2 action (like `screen.click` or `code.check`) returns `{ reply, confirm: { id, summary } }`; `watch.ts` stores `confirmId = out.confirm.id` so only that watch session can approve/deny via `POST /confirm`.
- **Timeout handling:** `watch.ts` races `work` against `TIMEOUT_MS = 45_000` and replies `"Still working, check the PC."` while keeping `inFlight = true` until `work` settles. Keep UI automation / search calls well under 45s (e.g. 5–15s timeouts on PowerShell/CDP), and note that `code.check` / test runs may trigger the 45s fallback cleanly without breaking `inFlight`.

---

## Primary Sources
- **Microsoft Learn — `SendInput`:** https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput
- **Microsoft Learn — `MOUSEINPUT` (`MOUSEEVENTF_ABSOLUTE`, `MOUSEEVENTF_VIRTUALDESK`):** https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-mouseinput
- **Microsoft Learn — `mouse_event` (superseded by `SendInput`):** https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-mouse_event
- **Microsoft Learn — `SetForegroundWindow`:** https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow
- **Microsoft Learn — `EnumWindows`:** https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-enumwindows
- **Microsoft Learn — `SetProcessDpiAwarenessContext` & `GetDpiForWindow`:** https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setprocessdpiawarenesscontext , https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getdpiforwindow
- **Microsoft Learn — High DPI Reference:** https://learn.microsoft.com/en-us/windows/win32/hidpi/high-dpi-reference
- **Microsoft Learn — UI Automation (`AutomationElement`, `InvokePattern`, `ControlType`):** https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.automationelement
- **Electron Docs — `screen` (`getDisplayMatching`, `scaleFactor`, `dipToScreenPoint`) & `desktopCapturer`:** https://www.electronjs.org/docs/latest/api/screen , https://www.electronjs.org/docs/latest/api/desktop-capturer
- **Google Gemini API Docs — Spatial Understanding (`[ymin, xmin, ymax, xmax]`, `[y, x]`, `0..1000`):** https://ai.google.dev/gemini-api/docs/image-understanding
- **Playwright Docs — `chromium.connectOverCDP`:** https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp
- **Native Addons in Electron (`electron-rebuild` / ABI):** https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules
