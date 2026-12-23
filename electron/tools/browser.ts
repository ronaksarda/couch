// His own browser: a hidden window inside this app. Websites open there, so the user's browser, tabs, mouse and keyboard stay
// free. It keeps its own cookies and is signed in nowhere until the user signs in on it (handOver shows the window for that).
// shortcut: reads the main page only, not frames from other sites. If that is missing too often, attach to frames with CDP.
import { app, BrowserWindow, screen } from 'electron';
import type { Rectangle } from 'electron';
import { HandsError, type Scene } from '../agent';
import type { SceneEl } from '../policy';
import { KEY_VK, MOD_VK, parseKeys } from './ui-math';

export const PAGE = -1; // stands for a window handle: "his browser"

let win: BrowserWindow | null = null;
let world = 0; // our scripts run beside the page's own, which cannot see or change them

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function open(): BrowserWindow {
  if (win && !win.isDestroyed()) return win;
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1280, area.width),
    height: Math.min(900, area.height),
    show: false,
    title: "Stick's browser",
    autoHideMenuBar: true,
    webPreferences: { partition: 'persist:stick-web', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const w = win;
  const wc = w.webContents;
  wc.setAudioMuted(true);
  // Websites get nothing from this PC: no camera, mic, location or notifications, no files, no other apps.
  wc.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  wc.session.setPermissionCheckHandler(() => false);
  wc.session.removeAllListeners('will-download');
  wc.session.on('will-download', (e) => e.preventDefault());
  const web = (url: string) => /^https?:\/\//i.test(url);
  wc.setWindowOpenHandler(({ url }) => {
    if (web(url)) setImmediate(() => void w.loadURL(url).catch(() => undefined)); // new tabs open in the same window
    return { action: 'deny' };
  });
  for (const ev of ['will-navigate', 'will-redirect'] as const) wc.on(ev as 'will-navigate', (e) => void (!web(e.url) && e.preventDefault()));
  wc.on('page-title-updated', (e, title) => (e.preventDefault(), w.setTitle(`${title} - Stick's browser`)));
  w.on('close', (e) => {
    if (quitting) return;
    e.preventDefault(); // the user closed it after a look: he may still need the page
    w.hide();
  });
  wc.debugger.attach('1.3');
  void cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  return w;
}
let quitting = false;
app.on('before-quit', () => (quitting = true));

const cdp = <T = any>(method: string, params: object = {}): Promise<T> => win!.webContents.debugger.sendCommand(method, params) as Promise<T>;

/** Run a function in our own world on the page. Arguments and result are plain JSON. */
async function inPage<T>(fn: string, ...args: unknown[]): Promise<T> {
  const call = async () => {
    const { frameTree } = await cdp('Page.getFrameTree');
    world = (await cdp('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'stick' })).executionContextId;
    return cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, contextId: world, returnByValue: true, awaitPromise: true });
  };
  // The page may move on in the middle of it: once more on the new one.
  const r = await call().catch(async () => (await sleep(300), call()));
  if (r.exceptionDetails) throw new HandsError('the page did not take that');
  return r.result.value as T;
}

/** Wait until the page stands still, at most ms. */
async function settle(ms = 8000) {
  const end = Date.now() + ms;
  await sleep(150);
  while (Date.now() < end) {
    if (!win!.webContents.isWaitingForResponse() && (await inPage<boolean>('() => document.readyState !== "loading" && !!document.body').catch(() => false))) break;
    await sleep(100);
  }
  await sleep(150);
}

export async function go(url: string) {
  const w = open();
  let failed = '';
  const load = w.loadURL(url).catch((e: Error & { code?: string }) => {
    if (e.code !== 'ERR_ABORTED') failed = e.code ?? 'no answer'; // aborted: the site itself moved on to another page
  });
  // The text is there long before the last picture and advert.
  const ready = new Promise<void>((r) => w.webContents.once('dom-ready', () => setTimeout(r, 250)));
  await Promise.race([load, ready, sleep(10_000)]);
  if (failed) throw new HandsError(`that page did not load (${failed})`);
  await settle(4000);
}

// Runs on the page. Numbers everything one can use, the way a person would name it. Kept in the document for click and type.
const COLLECT = `(max) => {
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const seen = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 1 && r.height > 1 && c.visibility !== 'hidden' && c.display !== 'none' && c.opacity !== '0'; };
  const q = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=textbox],[role=searchbox],[role=combobox],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=option],[role=menuitem],[role=row],h1,h2,h3,[role=alert]';
  const all = []; const walk = (root) => { for (const e of root.querySelectorAll('*')) { if (e.matches(q)) all.push(e); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(document);
  const label = (e) => {
    const by = (e.getAttribute('aria-labelledby') || '').split(' ').map((i) => i && document.getElementById(i)?.innerText).filter(Boolean).join(' ');
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName);
    const button = e.tagName === 'INPUT' && /^(submit|button|reset)$/.test(e.type);
    return clean(e.getAttribute('aria-label') || by || (field && e.labels?.[0]?.innerText) || (button && e.value) || e.placeholder || (!field && e.innerText) || e.title || e.querySelector?.('img[alt]')?.alt || e.querySelector?.('svg title')?.textContent || e.name || '').slice(0, 120);
  };
  const role = (e) => {
    const r = e.getAttribute('role'); const t = e.tagName;
    if (t === 'SELECT' || r === 'combobox') return 'ComboBox';
    if (t === 'INPUT' && /^(checkbox|radio)$/.test(e.type) || /^(checkbox|switch|radio)$/.test(r)) return e.type === 'radio' || r === 'radio' ? 'RadioButton' : 'CheckBox';
    if (t === 'INPUT' && /^(submit|button|reset|image)$/.test(e.type)) return 'Button';
    if (t === 'INPUT' || t === 'TEXTAREA' || e.isContentEditable || /^(textbox|searchbox)$/.test(r)) return 'Edit';
    if (r === 'tab') return 'TabItem'; if (r === 'option' || r === 'row') return 'ListItem'; if (r === 'menuitem') return 'MenuItem';
    if (/^H[123]$/.test(t) || r === 'alert') return 'Text';
    return t === 'A' || r === 'link' ? 'Hyperlink' : 'Button';
  };
  const near = (e) => { const r = e.getBoundingClientRect(); return r.bottom < 0 ? 1e5 - r.bottom : r.top; };
  const active = document.activeElement; const out = []; const kept = []; const names = new Set();
  for (const e of all.filter(seen).sort((a, b) => near(a) - near(b))) {
    const type = role(e), name = label(e); if (!name && !/Edit|ComboBox|CheckBox|RadioButton/.test(type)) continue;
    const key = type + name; if (/Hyperlink|Text/.test(type) && names.has(key)) continue; names.add(key);
    const r = e.getBoundingClientRect(); const secret = e.type === 'password' || /one-time-code|cc-(number|csc)/.test(e.autocomplete || '');
    kept.push(e);
    out.push({ id: kept.length, type, name, value: /CheckBox|RadioButton/.test(type) ? (e.checked || e.getAttribute('aria-checked') === 'true' ? 'on' : 'off') : secret ? '' : type === 'ComboBox' && e.selectedOptions ? clean(e.selectedOptions[0]?.text) : type === 'Edit' ? clean(e.value ?? e.innerText).slice(0, 200) : '', enabled: !e.disabled && e.getAttribute('aria-disabled') !== 'true', focused: e === active, password: secret, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });
    if (out.length >= max) break;
  }
  globalThis.stickEls = kept;
  return out;
}`;

export type PageEl = SceneEl & { rect: Rectangle };

export async function observePage(others: string[]): Promise<Scene & { els: PageEl[] }> {
  const w = open();
  let els: PageEl[] = [];
  for (let i = 0; i < 4 && els.length < 3; i++) {
    if (i) await sleep(400); // pages that build themselves after loading
    els = await inPage<PageEl[]>(COLLECT, 110);
  }
  const url = w.webContents.getURL();
  return { hwnd: PAGE, app: 'your browser', title: `${w.webContents.getTitle()} (${URL.canParse(url) ? new URL(url).hostname : 'empty'})`, windows: others, els: els.map((e) => ({ ...e, value: e.value || undefined })) };
}

/** The element, scrolled into view. Its name has to be the one policy judged. */
const FIND = `(id, name) => {
  const e = globalThis.stickEls?.[id - 1]; if (!e || !e.isConnected) return { bad: 'gone' };
  e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2;
  let top = document.elementFromPoint(x, y); while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
  return { x, y, select: e.tagName === 'SELECT', covered: !!top && top !== e && !e.contains(top) && !top.contains(e) && !(e.labels && [...e.labels].some((l) => l.contains(top))) };
}`;
type Found = { bad?: string; x: number; y: number; select: boolean; covered: boolean };

// The number belongs to a world that is rebuilt per call with the same name, so stickEls is still there until the page changes.
async function find(el: SceneEl): Promise<Found> {
  const f = await inPage<Found>(FIND, el.id, el.name);
  if (f.bad) throw new HandsError('it is not there anymore');
  return f;
}

async function mouse(x: number, y: number, button: 'left' | 'right' = 'left', clicks = 1) {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (let n = 1; n <= clicks; n++) for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button, clickCount: n });
}

export async function clickPage(el: SceneEl, button: 'left' | 'right' | 'double') {
  const f = await find(el);
  if (f.covered) throw new HandsError('something is on top of it, maybe a banner or a menu. Close that first');
  await mouse(f.x, f.y, button === 'right' ? 'right' : 'left', button === 'double' ? 2 : 1);
  await settle(5000);
}

export async function typePage(el: SceneEl | null, text: string, clear: boolean) {
  if (el) {
    const f = await find(el);
    if (f.select) {
      const ok = await inPage<boolean>(
        `(id, want) => { const e = globalThis.stickEls[id - 1]; const t = want.toLowerCase().trim(); const o = [...e.options].find((o) => o.text.toLowerCase().trim() === t) ?? [...e.options].find((o) => o.text.toLowerCase().includes(t)); if (!o) return false; e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; }`,
        el.id,
        text,
      );
      if (!ok) throw new HandsError('that list has no such choice');
      return;
    }
    await mouse(f.x, f.y);
    await sleep(80);
  }
  // Checked right before the text goes in: the page may have moved the cursor into a password box.
  const secret = await inPage<boolean>(`() => { const a = document.activeElement; return a?.type === 'password' || /one-time-code|cc-(number|csc)/.test(a?.autocomplete || ''); }`);
  if (secret) throw new HandsError('that is a password box, use do user');
  if (clear) await key('Ctrl+A');
  await cdp('Input.insertText', { text });
}

async function key(keys: string) {
  const k = parseKeys(keys);
  const vk = KEY_VK[k.key];
  const bits = { ctrl: 2, shift: 8, alt: 1 } as Record<string, number>;
  const modifiers = k.mods.reduce((n, m) => n | (bits[m.toLowerCase()] ?? 0), 0);
  const names: Record<number, string> = { 13: 'Enter', 9: 'Tab', 27: 'Escape', 8: 'Backspace', 46: 'Delete', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 33: 'PageUp', 34: 'PageDown', 36: 'Home', 35: 'End', 32: ' ' };
  const name = names[vk] ?? String.fromCharCode(vk).toLowerCase();
  const e = { key: name, code: names[vk] ?? `Key${name.toUpperCase()}`, windowsVirtualKeyCode: vk, modifiers };
  await cdp('Input.dispatchKeyEvent', { type: vk === 13 || (!modifiers && name.length === 1) ? 'keyDown' : 'rawKeyDown', ...(vk === 13 ? { text: '\r' } : {}), ...(modifiers === 2 && vk === 65 ? { commands: ['selectAll'] } : {}), ...e });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...e });
}

export async function keyPage(keys: string) {
  if (/^(ctrl|control)\s*\+\s*[ltwn]$/i.test(keys)) throw new HandsError('no tabs or address bar here. Use open with the https address');
  if (/^alt\s*\+\s*left$/i.test(keys)) win!.webContents.navigationHistory.goBack();
  else {
    if (!Object.keys(MOD_VK).length || !KEY_VK[parseKeys(keys).key]) throw new HandsError('unknown key');
    await key(keys);
  }
  await settle(5000);
}

export const scrollPage = (dir: 'up' | 'down') => inPage<void>(`(d) => { const s = document.scrollingElement; const before = s.scrollTop; s.scrollBy(0, d * innerHeight * 0.85); if (s.scrollTop === before) { const b = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, z) => z.clientHeight * z.clientWidth - a.clientHeight * a.clientWidth)[0]; b?.scrollBy(0, d * b.clientHeight * 0.85); } }`, dir === 'up' ? -1 : 1);

export const readPage = () => inPage<string>(`() => { const m = document.querySelector('article, main, [role=main]'); const t = m && m.innerText.length > 400 ? m.innerText : document.body.innerText; return (document.title + '\\n' + t).slice(0, 300000); }`);

export async function shotPage(): Promise<Buffer> {
  // A hidden window draws nothing by itself, so the usual screenshot command would wait for ever.
  const pic = await win!.webContents.capturePage(undefined, { stayHidden: true });
  if (pic.isEmpty()) throw new HandsError('there is no picture of that page');
  return pic.toJPEG(70);
}

export async function clickAtPage(x: number, y: number) {
  await mouse(x, y);
  await settle(5000);
}

export const pageSize = () => win!.getContentSize();
export const pageUrl = () => win!.webContents.getURL();

/** Where something on the page is on the screen. */
export function onScreen(r: Rectangle): Rectangle {
  const b = win!.getContentBounds();
  return { x: b.x + r.x, y: b.y + r.y, width: r.width, height: r.height };
}

export const pageTitle = async () => {
  if (!win || win.isDestroyed()) return '';
  const url = win.webContents.getURL();
  return `${win.webContents.getTitle()} (${URL.canParse(url) ? new URL(url).hostname : 'empty'})`;
};

/** The user has to see or do something there. */
export function showPage(on: boolean) {
  if (!win || win.isDestroyed()) return;
  if (!on) return win.hide();
  win.show();
  win.focus();
}

/** The task is over: nothing keeps running in there. */
export function restPage() {
  if (win && !win.isDestroyed() && !win.isVisible()) void win.loadURL('about:blank').catch(() => undefined);
}

/** For code.write: open a local page he just wrote, with the network off, and report what breaks. Nothing shows on screen. */
export async function tryPage(file: string, seconds = 2.5): Promise<{ errors: string[] }> {
  const t = new BrowserWindow({ width: 1000, height: 720, show: false, webPreferences: { partition: 'stick-try', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const errors: string[] = [];
  try {
    const wc = t.webContents;
    wc.setAudioMuted(true);
    wc.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    wc.session.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|blob|devtools):/i.test(d.url) }));
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('console-message', (e) => void (e.level === 'error' && errors.length < 8 && errors.push(`${e.message} (line ${e.lineNumber})`.slice(0, 300))));
    wc.debugger.attach('1.3');
    await Promise.race([t.loadFile(file).catch((e: Error) => errors.push(e.message)), sleep(6000)]);
    await sleep(seconds * 500);
    // Press what a person would press first, so a crash on "Start" shows up too.
    for (const vk of [13, 32, 39]) for (const type of ['rawKeyDown', 'keyUp']) await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: vk, key: { 13: 'Enter', 32: ' ', 39: 'ArrowRight' }[vk], code: { 13: 'Enter', 32: 'Space', 39: 'ArrowRight' }[vk] });
    for (const type of ['mousePressed', 'mouseReleased']) await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: 500, y: 360, button: 'left', clickCount: 1 });
    await sleep(seconds * 500);
    return { errors };
  } finally {
    t.destroy();
  }
}
