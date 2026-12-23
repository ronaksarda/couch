// Small local tools: screen dim overlay, app launch, note, clipboard.
import { app, BrowserWindow, clipboard, screen, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { access, appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { guardPath } from '../policy';
import { ref, rt, ToolError, type Tool } from './rt';

// ---------- screen.dim: click-through black overlay (a tool, restored on exit) ----------

let overlay: BrowserWindow | null = null;

export function dim(level: number) {
  const l = Math.min(85, Math.max(0, Math.round(level)));
  if (l === 0) {
    overlay?.destroy();
    overlay = null;
    return 0;
  }
  if (!overlay || overlay.isDestroyed()) {
    const b = screen.getPrimaryDisplay().bounds;
    overlay = new BrowserWindow({
      ...b,
      frame: false,
      transparent: false,
      backgroundColor: '#000000',
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setAlwaysOnTop(true, 'floating');
    overlay.showInactive();
  }
  overlay.setOpacity(l / 100);
  rt.raise();
  return l;
}
app.on('before-quit', () => dim(0));

// ---------- screen.brightness: real backlight via WMI (laptops); monitors without it get the dim overlay ----------

const ps = (cmd: string, timeout = 6000) =>
  new Promise<string>((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout, windowsHide: true }, (e, out) => (e ? rej(e) : res(String(out).trim()))));
const WMI = '-Namespace root/WMI -ClassName';

async function brightness(level: number | 'up' | 'down'): Promise<{ level: number; real: boolean }> {
  const step = (cur: number) => (typeof level === 'number' ? level : cur + (level === 'up' ? 20 : -20));
  try {
    const cur = Number((await ps(`(Get-CimInstance ${WMI} WmiMonitorBrightness).CurrentBrightness`)).split(/\s+/)[0]);
    if (!Number.isFinite(cur)) throw new Error('no-wmi');
    const want = Math.round(Math.min(100, Math.max(5, step(cur)))); // never fully black
    await ps(`Get-CimInstance ${WMI} WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=0;Brightness=${want}}`);
    dim(0);
    return { level: want, real: true };
  } catch {
    // External monitor: no backlight control from Windows. Fake it with the overlay (brightness 100 = no overlay).
    const cur = overlay && !overlay.isDestroyed() ? 100 - Math.round(overlay.getOpacity() * 100) : 100;
    const want = Math.round(Math.min(100, Math.max(15, step(cur))));
    dim(100 - want);
    return { level: want, real: false };
  }
}

// ---------- app.launch: Start Menu shortcuts, cached ----------

// Store apps (WhatsApp, Teams, Spotify...) have no shortcut file; Windows lists them with an app id. That list takes 5 to 25
// seconds, so the last one is kept on disk and used at once, while a new one is made in the background.
let apps: App[] | null = null;
let scanning: Promise<App[]> | null = null;
const appsFile = () => join(app.getPath('userData'), 'apps.json');

async function scan(): Promise<App[]> {
  const menus = [join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'), join(app.getPath('appData'), 'Microsoft\\Windows\\Start Menu\\Programs')];
  const desktops = [app.getPath('desktop'), join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Desktop')];
  const out: App[] = [];
  const have = new Set<string>();
  for (const d of [...menus, ...desktops]) {
    const files = await readdir(d, { recursive: menus.includes(d) }).catch(() => [] as string[]);
    for (const f of files) {
      const name = basename(f).replace(/\.(lnk|url)$/i, '');
      if (!/\.(lnk|url)$/i.test(f) || /uninstall|readme|help|documentation/i.test(f) || (desktops.includes(d) && have.has(n(name)))) continue;
      out.push({ name, path: join(d, f) });
      have.add(n(name));
    }
  }
  const store = await ps(
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; foreach ($i in (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items()) { if ($i.Path -like '*!*') { $i.Name + \"`t\" + $i.Path } }",
    90_000,
  );
  for (const l of store.split(/\r?\n/)) {
    const [name, id] = l.split('\t');
    if (name && id && !have.has(n(name))) out.push({ name, path: STORE + id.trim() });
  }
  apps = out;
  await writeFile(appsFile(), JSON.stringify(out)).catch(() => undefined);
  return out;
}

/** Every installed app. fresh = wait for a new scan: before saying that something is not installed. */
export async function listApps(fresh = false): Promise<App[]> {
  // A scan that failed is not remembered: half a list would send "open WhatsApp" to the website.
  scanning ??= scan().finally(() => setTimeout(() => (scanning = null), 5 * 60_000).unref());
  scanning.catch(() => (scanning = null));
  if (!apps && !fresh) {
    const saved = z.array(z.object({ name: z.string(), path: z.string() })).min(1).safeParse(await readFile(appsFile(), 'utf8').then(JSON.parse).catch(() => null));
    if (saved.success) apps ??= saved.data;
  }
  return !fresh && apps ? apps : scanning.catch(() => apps ?? []);
}

const STORE = 'shell:AppsFolder\\';

const SITES: Record<string, string> = {
  youtube: 'https://www.youtube.com/',
  'youtube music': 'https://music.youtube.com/',
  'yt music': 'https://music.youtube.com/',
  spotify: 'https://open.spotify.com/',
  gmail: 'https://mail.google.com/',
  netflix: 'https://www.netflix.com/',
  chatgpt: 'https://chatgpt.com/',
  whatsapp: 'https://web.whatsapp.com/',
  instagram: 'https://www.instagram.com/',
  google: 'https://www.google.com/',
  slack: 'https://app.slack.com/client',
  discord: 'https://discord.com/app',
  telegram: 'https://web.telegram.org/',
  messenger: 'https://www.messenger.com/',
  linkedin: 'https://www.linkedin.com/',
  github: 'https://github.com/',
  'google calendar': 'https://calendar.google.com/',
  'google docs': 'https://docs.google.com/',
};

const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

type App = { name: string; path: string };

/** Find an app by the name people say, or a known web app. Several matches are returned, not guessed. */
async function findApp(name: string): Promise<{ app: App } | { many: App[] } | { site: string } | { none: true }> {
  const q = n(name);
  if (!q) return { none: true };
  const match = (list: App[]) => {
    const exact = list.filter((x) => n(x.name) === q);
    return exact.length ? exact : list.filter((x) => n(x.name).startsWith(q) || n(x.name).split(' ').includes(q) || (q.length >= 4 && n(x.name).includes(q)));
  };
  let hits = match(await listApps());
  if (!hits.length) hits = match(await listApps(true)); // maybe new since the last scan. The website is only for what is not installed
  const uniq = [...new Map(hits.map((h) => [n(h.name), h])).values()];
  if (uniq.length > 1) return { many: uniq };
  // Web apps people call "apps": no Start Menu entry, so open the site. Fixed list, never a URL from the model.
  return uniq.length ? { app: uniq[0] } : SITES[q] ? { site: SITES[q] } : { none: true };
}

/** "Open Spotify": an installed app he already knows by exactly that name. No brain needed. */
export const knowsApp = (name: string) => apps?.some((a) => n(a.name) === n(name)) ?? false;

/** The address of a full https link, or of a well-known site that has no app installed here. */
export function siteUrl(name: string): string | null {
  if (/^https:/i.test(name)) return URL.canParse(name) ? new URL(name).href : null;
  return apps?.some((a) => n(a.name).split(' ').includes(n(name)) || n(a.name) === n(name)) ? null : (SITES[n(name)] ?? null);
}

let browserCmd: string | undefined; // how Windows starts the default browser

/** A site for him gets a window of its own, so the tab the user is looking at stays. */
async function ownWindow(url: string) {
  browserCmd ??= await ps(
    "$id = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice').ProgId; (Get-ItemProperty \"Registry::HKEY_CLASSES_ROOT\\$id\\shell\\open\\command\").'(default)'",
  ).catch(() => undefined);
  const exe = /^"([^"]+\.exe)"/i.exec(browserCmd ?? '')?.[1] ?? '';
  const flag = /\\firefox\.exe$/i.test(exe) ? '-new-window' : /\\(chrome|msedge|brave|vivaldi|opera)\.exe$/i.test(exe) ? '--new-window' : '';
  if (!flag) return shell.openExternal(url);
  spawn(exe, [flag, url], { detached: true, stdio: 'ignore' }).on('error', () => void shell.openExternal(url)).unref();
}

/** For the agent loop: open it, or say why not. */
export async function openApp(name: string): Promise<{ opened: string } | { many: string[] } | { none: true }> {
  if (/^https:/i.test(name)) {
    const url = siteUrl(name);
    if (!url) return { none: true };
    await ownWindow(url);
    return { opened: new URL(url).hostname };
  }
  const r = await findApp(name);
  if ('many' in r) return { many: r.many.map((x) => x.name) };
  if ('none' in r) return r;
  if ('site' in r) await ownWindow(r.site);
  else await launch(r.app.path);
  return { opened: 'app' in r ? r.app.name : name };
}

export const localTools: Record<string, Tool<any>> = {
  'screen.dim': {
    async run(a: { level: number }) {
      const l = dim(a.level);
      return { say: l === 0 ? 'Lights back. Squint responsibly.' : `Dimmed to ${l} percent. Better?` };
    },
  },
  'screen.brightness': {
    async run(a: { level: number | 'up' | 'down' }) {
      const b = await brightness(a.level);
      return { say: b.real ? `Brightness ${b.level} percent.` : `This monitor won't let me, so I faked it. ${b.level} percent.` };
    },
  },
  'app.launch': {
    async run(a: { name: string }, ctx) {
      const r = await findApp(a.name);
      // "It's an app on my desktop": then the website is the wrong answer.
      if ('none' in r || ('site' in r && /\b(desktop app|(app|installed) on (my|the|this) (pc|desktop|laptop|computer)|not (in )?(the |my )?(browser|website|web))\b/i.test(ctx.userText))) throw new ToolError(`Can't find ${a.name} on this PC.`);
      if ('site' in r) {
        await shell.openExternal(r.site);
        return { say: `Opening ${a.name} in your browser.` };
      }
      // Several match: the shortest name is the app itself, the longer ones are its helpers.
      const hit = 'many' in r ? [...r.many].sort((x, y) => Number(n(y.name).startsWith(n(a.name))) - Number(n(x.name).startsWith(n(a.name))) || x.name.length - y.name.length)[0] : r.app;
      await launch(hit.path);
      return { say: `Opening ${hit.name}.` };
    },
  },
  'system.volume': {
    async run(a: { action: 'up' | 'down' | 'mute' }) {
      // Windows media keys: 175 up, 174 down, 173 mute. One press moves 2 percent, so up/down press five times.
      const key = { up: 175, down: 174, mute: 173 }[a.action];
      await ps(`$w = New-Object -ComObject WScript.Shell; 1..${a.action === 'mute' ? 1 : 5} | ForEach-Object { $w.SendKeys([char]${key}) }`);
      return { say: a.action === 'mute' ? 'Mute toggled.' : `Volume ${a.action}.` };
    },
  },
  'system.lock': {
    async run() {
      spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => undefined).unref();
      return { say: 'Locked. Nobody touches my PC.' };
    },
  },
  'system.sleep': {
    async prepare() {
      return { action: 'Put the PC to sleep', source: '-', dest: '-', size: '-', fingerprint: async () => 'sleep' };
    },
    async run() {
      // Wait a few seconds: the reply must reach the watch before the Wi-Fi goes down.
      setTimeout(() => void ps("Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)").catch(() => undefined), 3000);
      return { say: 'Going to sleep. Finally, a good idea.' };
    },
  },
  'note.add': {
    async run(a: { text: string }) {
      const dir = join(app.getPath('documents'), 'Couch');
      await mkdir(dir, { recursive: true });
      const stamp = new Date().toLocaleString('sv-SE').slice(0, 16);
      // .txt, not .md: Notepad asks "Open file from an untrusted source?" for every markdown file it is handed.
      const file = join(dir, 'notes.txt');
      // One-time move of notes kept as notes.md; never over an existing notes.txt.
      if (await access(file).then(() => false, () => true)) await rename(join(dir, 'notes.md'), file).catch(() => undefined);
      await appendFile(file, `- ${stamp} ${a.text.replace(/\r?\n/g, ' ')}\n`);
      // Open it in Windows Notepad so the note is right there on screen. (Sticky Notes has no way for apps to add notes.)
      spawn('notepad.exe', [file], { detached: true, stdio: 'ignore', windowsHide: false }).on('error', () => undefined).unref();
      return { say: 'Wrote it down. It is in Notepad.' };
    },
  },
  'clipboard.copy': {
    async run(a: { text?: string; ref?: string }, ctx) {
      if (a.text) {
        clipboard.writeText(a.text);
        return { say: 'Copied.' };
      }
      const it = ref(a.ref, ctx);
      if (it.kind !== 'file') {
        clipboard.writeText(String(it.data.url ?? it.title));
        return { say: 'Copied the link.' };
      }
      const g = await guardPath(String(it.data.path), rt.settings().roots, { exactNamed: true });
      if (!g.ok) throw new ToolError("That one's off limits.", 'refuse');
      clipboard.writeText(g.real);
      return { say: 'Path copied.' };
    },
  },
};

/** Only paths and ids from our own Start Menu scan are ever launched. */
export async function launch(path: string) {
  if (!(await listApps()).some((x) => x.path === path)) throw new ToolError('Not an app I know.', 'refuse');
  if (path.startsWith(STORE)) return void spawn('explorer.exe', [path], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
  const err = await shell.openPath(path);
  if (err) throw new ToolError("Windows wouldn't start it.");
}
