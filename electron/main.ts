import { spawn } from 'node:child_process';
import { app, BrowserWindow, powerSaveBlocker, dialog, globalShortcut, ipcMain, Menu, nativeImage, screen, session, shell, Tray, type IpcMainEvent, type MenuItemConstructorOptions, type Rectangle } from 'electron';
import { config as loadEnv } from 'dotenv';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { z } from 'zod';
import { loadSettings, saveSettings, type Settings } from './settings';
import { ASKS_HELP, HELP, HELP_SAID, line, type LineKind } from './persona';
import { isNoise, speak, sttReady, transcribe, ttsReady } from './voice';
import * as drive from './drive';
import type { CardItem, CouchEvent, DeviceView, GuyState, Rect } from './preload';
import * as workflow from './workflow';
import { brainStatus, ollamaTag, pullModel, setProvider, setRateLimitHook, TAG_SIZES } from './gemma';
import { initRegistry, listDevices, setSimVisible, type DeviceState } from './devices/registry';
import { addFact, closeMemory, forgetMe, initMemory, knowsAnything } from './memory';
import * as onboarding from './onboarding';
import { forgetLearned, initLearn, learnedSummary } from './learn';
import { afterWake, startWake, stopWake, type Heard } from './wake';
import { forgetPeople, initPeople, peopleFile } from './people';
import { flushTrace, initTrace } from './trace';
import type { Step } from './policy';
import { getChaos, initSim, simState } from './devices/sim';
import { adapterFor } from './devices/adapters';
import { onDeviceState } from './tools/devices';
import { cardAction, fileTools, resetIndex, setRoots, startIndex } from './tools/files';
import { warmUp } from './tools/hands';
import { dim } from './tools/local';
import { playerBounds } from './tools/media';
import { cancelSchedule, listSchedules, startSchedules } from './tools/schedule';
import { cleanupSessions } from './tools/web';
import { rt, type Item } from './tools/rt';
import { lanAddress, startWatch, watchCert, type WatchReply } from './watch';

// Chromium gives audio "focus" to one player at a time: a video starting paused his voice. Both play now.
app.commandLine.appendSwitch('disable-features', 'AudioFocusEnforcement,MediaSessionService,HardwareMediaKeyHandling');

// Keys: a .env next to the app (dev), or in the user data folder (installed build). Never sent to the renderer.
// The user data file comes first: dotenv keeps the first value it sees, even an empty one copied from .env.example.
loadEnv({ path: [join(app.getPath('userData'), '.env'), join(app.getAppPath(), '.env')], quiet: true });
initTrace(); // Sentry must start before the app is ready; it is a no-op without SENTRY_DSN

const DEV_URL = process.env.VITE_DEV_SERVER_URL; // set only by `npm run dev`
const COUCH_W = 240;
const COUCH_H = 210;
const HOTKEYS = ['Control+Alt+Space', 'Control+Shift+Space', 'Alt+`', 'Control+Alt+C', 'F9'];
const STOP_KEY = 'Control+Alt+X';
const SLEEP_MS = 5 * 60_000;
// The public download page.
const SITE_URL = process.env.COUCH_SITE_URL || 'https://ronaksarda.github.io/stickman/';

let settings: Settings;
let couch: BrowserWindow;
let results: BrowserWindow;
let devices: BrowserWindow;
let setup: BrowserWindow | null = null;
let privacy: BrowserWindow | null = null;
let indexing = false;
const tileRects = new Map<string, Rect>();
// Every card ever shown, by key, so an older card's buttons act on that card's own file. Bounded.
const cardItems = new Map<string, Item>();
let setNo = 0;
let undoTimer: NodeJS.Timeout | null = null;
let tray: Tray;
let quitting = false;
let osReducedMotion = false;

let guy: GuyState = 'idle';
let phase: drive.Phase = 'idle';
let listening = false;
let skipAudio = false; // the user typed instead of talking: drop the half-recording
let sayId = 0;
let agentBusy = false; // the agent loop is on a task
let chatOpen = false; // the chat only shows when the user opens it, never on its own
let sleepTimer: NodeJS.Timeout | null = null;
let sulkTimer: NodeJS.Timeout | null = null;
let watchOut: WatchReply | null = null; // what he says during a watch request, sent back to the watch
let watchJob: Promise<unknown> | null = null;
let watchAsked: () => void = () => undefined;
let watchServers: Server[] = [];

// ---------- helpers ----------

const pageUrl = (page: 'index' | 'results' | 'devices' | 'onboarding' | 'privacy') =>
  DEV_URL ? new URL(`${page}.html`, DEV_URL).href : `file://${join(__dirname, '../renderer', `${page}.html`).replace(/\\/g, '/')}`;
const appOrigin = () => (DEV_URL ? new URL(DEV_URL).origin : 'file://');
const isAppUrl = (url: string) => (DEV_URL ? url.startsWith(new URL(DEV_URL).origin + '/') : url.startsWith('file://'));

function emit(target: BrowserWindow | null, ev: CouchEvent) {
  if (target && !target.isDestroyed()) target.webContents.send('evt', ev);
}

function pushState() {
  const state = phase !== 'idle' ? phase : agentBusy && guy !== 'listening' && guy !== 'talking' ? 'working' : guy;
  emit(couch, { t: 'state', state });
  emit(results, { t: 'state', state: guy === 'thinking' && !agentBusy ? 'thinking' : state });
}

function setGuy(s: GuyState) {
  guy = s;
  pushState();
  if (sleepTimer) clearTimeout(sleepTimer);
  if (s === 'idle') sleepTimer = setTimeout(() => guy === 'idle' && phase === 'idle' && setGuy('asleep'), SLEEP_MS);
}

function sulk() {
  setGuy('sulking');
  if (sulkTimer) clearTimeout(sulkTimer);
  sulkTimer = setTimeout(() => guy === 'sulking' && setGuy('idle'), 6000);
}

/** Bubble first, voice after. Every voice line also shows as text. */
function say(text: string, cacheAudio = false) {
  const id = ++sayId;
  emit(couch, { t: 'say', id, text });
  emit(results, { t: 'say', id, text });
  watchOut?.reply.push(text);
  demoLog({ say: text, id });
  if (guy === 'idle') setGuy('talking');
  if (!settings.voice || settings.muted) return;
  void speak(text, cacheAudio).then((bytes) => {
    if (settings.muted) return;
    emit(couch, { t: 'audio', id, bytes }); // the couch queues lines in order
    if (process.env.COUCH_DEMO && bytes) writeFileSync(`${process.env.COUCH_DEMO}.say-${id}.mp3`, bytes), demoLog({ audio: id });
  });
}
const sayKind = (k: LineKind) => say(line(k), true); // fixed lines repeat: cache their audio. Dynamic replies are never cached.

function failed(e: unknown) {
  console.error('[couch] error:', e instanceof Error ? e.name : 'unknown'); // never messages: they can hold text or paths (edge 51)
  sayKind('error');
  sulk();
}

// ---------- windows ----------

const secure = {
  preload: join(__dirname, 'preload.js'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: false,
};

function createCouch() {
  const home = drive.cornerPoint(screen.getPrimaryDisplay().workArea, settings.homeCorner.corner, COUCH_W, COUCH_H);
  couch = new BrowserWindow({
    ...home,
    width: COUCH_W,
    height: COUCH_H,
    useContentSize: true,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: false, // a click on him never takes the keyboard away from the user, and he is not in Alt+Tab
    show: false,
    title: 'Stick',
    icon: trayIcon(),
    webPreferences: { ...secure, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
  });
  // 'floating' = above normal windows, below the Alt+Tab screen, the taskbar and fullscreen games.
  couch.setAlwaysOnTop(true, 'floating');
  // Windows can nudge the size when crossing monitors with different scaling; force it back.
  couch.on('resize', () => {
    const [w, h] = couch.getSize();
    if (w !== COUCH_W || h !== COUCH_H) couch.setBounds({ ...couch.getBounds(), width: COUCH_W, height: COUCH_H });
  });
  const showCouch = () => couch.showInactive();
  couch.once('ready-to-show', showCouch);
  couch.webContents.once('did-finish-load', showCouch);
  couch.on('close', (e) => !quitting && e.preventDefault());
  void couch.loadURL(pageUrl('index'));
}

const TALK = { width: 360, height: 560 };
const mouseIn = new Set<BrowserWindow>();

/** The chat: comic balloons on a see-through window next to him. Hidden until asked for; only the balloons take the mouse. */
function createTalk() {
  results = new BrowserWindow({
    ...TALK,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Stick: dialogue',
    icon: trayIcon(),
    webPreferences: { ...secure, backgroundThrottling: false },
  });
  results.setAlwaysOnTop(true, 'floating');
  results.setIgnoreMouseEvents(true);
  results.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    showTalk(false);
  });
  // A crashed window would leave him silent until a restart.
  results.webContents.on('render-process-gone', () => !quitting && setTimeout(() => results.reload(), 500));
  void results.loadURL(pageUrl('results'));
}

/** Beside his home corner, tail at his head. Off to the side of the video player when that is open. */
function dockTalk() {
  if (!results || results.isDestroyed()) return;
  const h = drive.homeBounds();
  const area = screen.getDisplayMatching(h).workArea;
  const { width, height } = TALK;
  const mid = h.x + h.width / 2;
  const left = mid - 26 - width >= area.x; // he stands on the right of it when there is room
  let x = left ? mid - 26 - width : mid + 26;
  const want = h.y + 178 - height; // 178: just under his chin, plus the type box
  const y = Math.min(Math.max(want, area.y), area.y + area.height - height);
  const p = playerBounds();
  const clash = p && x < p.x + p.width && p.x < x + width && y < p.y + p.height && p.y < y + height;
  if (clash) x = Math.max(area.x, p.x - width - 12);
  results.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
  emit(results, { t: 'dock', side: left ? 'left' : 'right', tail: !clash && Math.abs(want - y) < 20 });
}

function showTalk(on: boolean, focus = false) {
  chatOpen = on;
  for (const w of [couch, results]) emit(w, { t: 'talk', open: on });
  buildTray();
  if (!on) return results.hide();
  dockTalk();
  if (focus) {
    results.show();
    results.focus();
    emit(results, { t: 'openInput' });
  } else if (!results.isVisible()) results.showInactive();
}

/** A question, a choice or a long answer: only that one card shows, then it goes away again. */
function peek() {
  if (chatOpen || results.isVisible()) return;
  dockTalk();
  results.showInactive();
}

function showCard(title: string, body: string) {
  peek();
  emit(results, { t: 'card', title, body });
}

// ---------- devices panel ----------

function createDevices() {
  devices = new BrowserWindow({
    width: 380,
    height: 440,
    show: false,
    frame: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'Stick: devices',
    icon: trayIcon(),
    backgroundColor: '#fffaf0',
    webPreferences: secure,
  });
  devices.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    devices.hide();
    saveAndApply({ devicesPanel: false });
  });
  devices.once('ready-to-show', () => settings.devicesPanel && devices.showInactive());
  void devices.loadURL(pageUrl('devices'));
}

const view = (id: string, state: DeviceState, online = true): DeviceView | null => {
  const d = listDevices().find((x) => x.id === id);
  return d ? { id, name: d.name, room: d.room, kind: d.kind, adapter: d.adapter, state, online } : null;
};

function pushDevice(id: string, state: DeviceState, online = true) {
  emit(devices, { t: 'device', id, state, online });
}

/** Full list for the panel. Real devices are read with a short timeout; silence shows as offline, never as a guess. */
async function pushDeviceList() {
  const list = await Promise.all(
    listDevices().map(async (d) => {
      if (d.adapter === 'sim') return view(d.id, getChaos(d.id).offline ? {} : simState(d.id), !getChaos(d.id).offline);
      try {
        const s = await Promise.race([adapterFor(d).getState(), new Promise<never>((_, r) => setTimeout(() => r(new Error('timeout')), 3500))]);
        return view(d.id, s);
      } catch {
        return view(d.id, {}, false);
      }
    }),
  );
  emit(devices, { t: 'devices', list: list.filter((x): x is DeviceView => x !== null) });
}

// ---------- setup and privacy windows ----------

/** Lost him? A tray click puts him on top of the other windows. */
function summon() {
  couch.showInactive();
  couch.moveTop();
  say('Here I am.');
}

function setupWindow(): BrowserWindow {
  if (setup && !setup.isDestroyed()) return setup;
  setup = new BrowserWindow({ width: 640, height: 720, show: false, title: 'Stick setup', icon: trayIcon(), autoHideMenuBar: true, webPreferences: secure });
  setup.on('closed', onboarding.stopQuestions);
  void setup.loadURL(pageUrl('onboarding'));
  return setup;
}

function showPrivacy() {
  if (!privacy || privacy.isDestroyed()) {
    privacy = new BrowserWindow({ width: 720, height: 640, title: 'What leaves this machine', icon: trayIcon(), autoHideMenuBar: true, webPreferences: secure });
    void privacy.loadURL(pageUrl('privacy'));
  }
  privacy.show();
  privacy.focus();
}

/** Index and watch only after the folder consent. Called once onboarding saves, or at boot when already set up. */
function startFiles() {
  if (indexing) return setRoots(settings.roots);
  indexing = true;
  startIndex();
}

/** Edge 48: name each missing key once (ever), say what still works. Never the key values. */
function keyNotices() {
  const file = join(app.getPath('userData'), 'key-notices.json');
  let told: string[] = [];
  try {
    told = JSON.parse(readFileSync(file, 'utf8')) as string[];
  } catch {
    // first time
  }
  const missing: [string, boolean, string][] = [
    ['ELEVENLABS_API_KEY', !process.env.ELEVENLABS_API_KEY, 'voice. Type instead'],
    ['ELEVENLABS_VOICE_ID', !!process.env.ELEVENLABS_API_KEY && !ttsReady(), 'my voice. Bubbles only'],
    ['SERPAPI_API_KEY', !process.env.SERPAPI_API_KEY, 'web search and YouTube search'],
    ['BROWSERBASE_API_KEY', !process.env.BROWSERBASE_API_KEY || !process.env.BROWSERBASE_PROJECT_ID, 'the cloud browser (checking pages, reading pages)'],
    ['GEMINI_API_KEY', settings.brain === 'gemini' && !process.env.GEMINI_API_KEY, 'the cloud brain'],
  ];
  const now = missing.filter(([k, gone]) => gone && !told.includes(k));
  if (!now.length) return;
  showCard('Missing keys', now.map(([k, , what]) => `No ${k}: no ${what}. Right-click my icon near the clock, then AI keys and setup.`).join('\n'));
  writeFileSync(file, JSON.stringify([...told, ...now.map(([k]) => k)]));
}

async function doForgetMe() {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Forget me', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Forget me',
    message: 'Delete your taste profile, habits and play history, everything he learned, the install id, and the file index?',
    detail: 'Your files are not touched. Stick rebuilds the index next time.',
  });
  if (response !== 0) return;
  const warn = await forgetMe();
  forgetLearned();
  forgetPeople();
  await resetIndex();
  indexing = false;
  saveAndApply({ shortcuts: [] });
  startFiles();
  say(warn ?? 'Forgot you. Who are you again?');
}

async function addFolder() {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  const p = r.filePaths[0];
  if (r.canceled || !p) return;
  if (p.startsWith('\\\\')) return say("Network drives aren't allowed. Local folders only.");
  if (!settings.roots.includes(p)) saveAndApply({ roots: [...settings.roots, p] });
  startFiles();
}

function about() {
  void dialog
    .showMessageBox({
      type: 'info',
      title: 'About Stick',
      message: `Stick ${app.getVersion()}`,
      detail: `A small stickman who works your PC for you. Brain: open-weight Gemma, local through Ollama by default.\nMIT license.${SITE_URL ? `\n${SITE_URL}` : ''}`,
      buttons: SITE_URL ? ['Open website', 'Close'] : ['Close'],
    })
    .then(({ response }) => SITE_URL && response === 0 && void shell.openExternal(SITE_URL));
}

/** Tray actions reuse the workflow with a fixed plan: same policy check, same confirm sheet. */
const runSteps = (label: string, steps: Step[]) => void workflow.request(label, false, steps);

// ---------- requests ----------

const QUIT_LINES = ['Okay, heading out.', 'Shutting down. See you later.', 'Bye.'];

function quitWithGoodbye() {
  say(QUIT_LINES[Math.floor(Math.random() * QUIT_LINES.length)]);
  setTimeout(() => app.quit(), 2200); // let the goodbye bubble show first
}

const pickLine = (xs: string[]) => xs[Math.floor(Math.random() * xs.length)];

// "close yourself", "quit", "go away": everything shuts down, nothing left running.
const isQuit = (text: string) =>
  /^(please )?((close|quit|exit|shut ?down|turn off|go away|leave|kill)( (yourself|the app|couch|stick|now|everything|it all))*|stop (yourself|the app|couch|stick))( please)?[.!]*$/i.test(text);

/**
 * Run one watch request and collect what he says meanwhile. The couch window behaves exactly as for typed text.
 * A question in the middle of a task goes back to the watch at once; its answer then waits for the rest of that task.
 */
async function forWatch(work: () => unknown): Promise<WatchReply> {
  const out: WatchReply = { reply: [] };
  watchOut = out;
  const asked = new Promise<void>((r) => (watchAsked = r));
  const r = work();
  const job: Promise<unknown> = r === 'mid' && watchJob ? watchJob : Promise.resolve(r);
  watchJob = job;
  // Until the task itself is over, it stays a watch request: no Full control.
  const over = () => {
    if (watchJob === job) watchJob = watchOut = null;
  };
  void job.then(over, over);
  await Promise.race([job, asked]);
  return out;
}

// "Mute yourself", "stop talking" is his voice. Plain "mute" stays the PC's sound.
const HUSH = /^(?:hey |ok |please |stick |couch )*(?:(?:mute|silence) (?:yourself|your voice)|(?:stop|quit) talking|be quiet|shut up|(unmute (?:yourself|your voice)|(?:you can )?(?:talk|speak) again))(?: please)?[.!]*$/i;

async function handleText(raw: string, stalled = false) {
  const text = raw.trim();
  if (text) emit(results, { t: 'you', text });
  if (isNoise(text)) {
    sayKind('huh');
    setGuy('idle');
    return;
  }
  if (onboarding.answer(text)) return void setGuy('idle'); // one of the five setup questions is open
  // "Remember to call Mom at 6" is a reminder, not a fact: that goes to the brain.
  // Memory, answered here: saving a fact, re-asking the questions, or admitting he knows nothing yet.
  const rem = /^(?:hey |couch |stick |please )*(?:remember|don'?t forget|note to self|keep in mind)(?: that)?[:,]? (?!to\b)(.{3,200})$/i.exec(text);
  if (rem) {
    addFact(rem[1].replace(/[.!]+$/, ''));
    return void say(pickLine(['Got it. Remembered.', "Noted. I'll remember that.", 'Filed away.']));
  }
  if (/^(?:(?:hey|couch|stick|please|can you) )*(?:ask me|redo|update|change|set up|setup) (?:about )?(?:my |the |your )?(?:preferences|taste|questions|likes)\b.{0,12}$/i.test(text)) {
    say('Sure. Five questions. Answer each one, or say skip.');
    return void setTimeout(() => onboarding.askAgain(), 2500);
  }
  if (/\b(what do you know about me|what do i like|my (\w+ )?(preferences|taste|favou?rites?)|do you (know|remember) (me|what i like))[?.! ]*$/i.test(text) && !knowsAnything()) {
    return void say("I don't know much yet. Say 'remember I love sci-fi', or 'ask me my preferences'.");
  }
  if (isQuit(text)) return quitWithGoodbye();
  const quiet = HUSH.exec(text.trim());
  if (quiet) return void (setMuted(!quiet[1]), setGuy('idle'));
  if (ASKS_HELP.test(text)) {
    emit(results, { t: 'card', title: 'What I can do', body: HELP });
    return void say(pickLine(HELP_SAID));
  }
  try {
    await workflow.request(text, stalled);
  } catch (e) {
    failed(e);
  }
}

function setMuted(on: boolean) {
  saveAndApply({ muted: on });
  if (on) emit(couch, { t: 'stopAudio' });
  emit(couch, { t: 'status', text: on ? 'Muted. Still working.' : 'Voice is back.' });
  buildTray();
}

function setListen(on: boolean) {
  emit(couch, { t: 'listen', on });
  if (on) emit(couch, { t: 'status', text: 'Listening...' });
}

/** Typed in the dialogue, or an empty result from the recorder. */
function typed(text: string) {
  if (listening) {
    // The recorder ended with nothing (silence), or the user typed while the mic was on: the next mic press must start, not stop.
    skipAudio = !!text;
    listening = false;
    setListen(false);
  }
  void handleText(text);
}

async function handleAudio(bytes: Uint8Array, mime: string) {
  if (skipAudio) return void (skipAudio = false);
  listening = false;
  setListen(false);
  if (!settings.voice) return setGuy('idle'); // voice off: no audio leaves the machine
  if (!sttReady()) {
    say('No voice key set up. Type it instead.');
    showTalk(true);
    return setGuy('idle');
  }
  setGuy('thinking'); // he scratches his head while listening back; no "on it" line before the answer
  let text: string;
  try {
    text = await transcribe(bytes, mime);
  } catch (e) {
    console.error('[couch] stt failed:', e instanceof Error ? e.name : 'unknown');
    say('Voice service is down. Type it for me.');
    showTalk(true);
    return setGuy('idle');
  }
  await handleText(text, true);
}

let checking = false; // is it really for him?
/** "Hey couch" was heard on this PC. Alone it is like a click on him; with a request behind it, the request starts at once. */
async function called({ audio }: Heard) {
  if (!settings.voice || settings.pauseListening || listening || checking) return;
  if (!audio) return onHotkey();
  if (!sttReady()) return;
  checking = true;
  const text = await transcribe(audio, 'audio/wav').catch(() => '');
  checking = false;
  const wish = afterWake(text);
  if (wish === null || listening) return; // the TV, or a coach: nothing happens
  if (isNoise(wish)) return onHotkey();
  emit(couch, { t: 'stopAudio' });
  setGuy('thinking');
  await handleText(wish, true);
}

let wakeTries = 0;
function setWake() {
  if (!settings.wakeWord || !settings.voice || settings.pauseListening) return stopWake();
  startWake(
    (h) => ((wakeTries = 0), void called(h)),
    (why) => {
      stopWake();
      if (why === 'no-english') {
        say('Windows has no English speech pack here, so I cannot hear my name. Click me instead.');
        return saveAndApply({ wakeWord: false });
      }
      // The microphone was unplugged, or the helper died: try again, less and less often.
      setTimeout(setWake, Math.min(300_000, 5000 * 2 ** wakeTries++)).unref();
    },
  );
}

function onHotkey() {
  emit(couch, { t: 'stopAudio' }); // edge 4: talking gets cut off, we listen
  if (!settings.voice || settings.pauseListening) {
    showTalk(true, true);
    return;
  }
  listening = !listening; // globalShortcut has no key-up: press to start, press to stop
  setListen(listening);
  setGuy(listening ? 'listening' : 'thinking');
}

function registerHotkey(): boolean {
  globalShortcut.unregisterAll();
  let ok = false;
  try {
    ok = globalShortcut.register(settings.hotkey, onHotkey);
  } catch {
    ok = false;
  }
  try {
    globalShortcut.register(STOP_KEY, () => void workflow.stop());
  } catch {
    // taken by another app: saying or typing "stop" still works
  }
  if (!ok) say(`Can't grab ${settings.hotkey}. Something else has it. Pick one in the tray.`, false);
  tray?.setToolTip(ok ? `Stick (${settings.hotkey}, stop: ${STOP_KEY})` : 'Stick: hotkey taken, change it here');
  return ok;
}

// ---------- IPC ----------

const Cmd = z.discriminatedUnion('c', [
  z.object({ c: z.literal('ready'), osReducedMotion: z.boolean() }),
  z.object({ c: z.literal('hit'), over: z.boolean() }),
  z.object({
    c: z.literal('drag'),
    phase: z.enum(['start', 'move', 'end']),
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  z.object({ c: z.literal('text'), text: z.string().max(4000) }),
  z.object({
    c: z.literal('audio'),
    bytes: z.instanceof(Uint8Array).refine((b) => b.byteLength > 0 && b.byteLength <= 5_000_000),
    mime: z.string().regex(/^audio\/[\w.+-]+(;\s*codecs=[\w.,-]+)?$/),
  }),
  z.object({ c: z.literal('micError') }),
  z.object({ c: z.literal('mic') }),
  z.object({ c: z.literal('cardGone') }),
  z.object({ c: z.literal('toggleTalk') }),
  z.object({ c: z.literal('mute') }),
  z.object({ c: z.literal('talkReady') }),
  z.object({ c: z.literal('stop') }),
  z.object({ c: z.literal('hideDevices') }),
  z.object({ c: z.literal('spoken'), id: z.number().int() }),
  z.object({ c: z.literal('confirm'), id: z.string().uuid(), yes: z.boolean() }),
  z.object({ c: z.literal('pick'), index: z.number().int().min(-1).max(9) }),
  z.object({ c: z.literal('cardAction'), key: z.string().regex(/^\d{1,6}:r[1-9]$/), action: z.enum(['open', 'reveal', 'copyPath']) }),
  z.object({ c: z.literal('undo') }),
  z.object({ c: z.literal('menu') }),
  z.object({ c: z.literal('quit') }),
  z.object({ c: z.literal('devicesReady') }),
  z.object({ c: z.literal('obCheck') }),
  z.object({ c: z.literal('obInstall') }),
  z.object({ c: z.literal('obDownload') }),
  z.object({ c: z.literal('obPermissions') }),
  z.object({ c: z.literal('obAddFolder') }),
  z.object({
    c: z.literal('obSave'),
    roots: z.array(z.string().max(500)).max(20),
    voice: z.boolean(),
    simHome: z.boolean(),
    lanDiscovery: z.boolean(),
    sendFileNames: z.boolean(),
    sendFileContents: z.boolean(),
    fullControl: z.boolean(),
  }),
  z.object({ c: z.literal('obAnswer'), text: z.string().max(300) }),
  z.object({ c: z.literal('obSkip') }),
  z.object({ c: z.literal('obPrivacy') }),
  z.object({ c: z.literal('obKeys'), keys: z.partialRecord(z.enum(onboarding.KEY_NAMES), z.string().regex(/^[\w\-.]{0,200}$/)) }),
  z.object({
    c: z.literal('tiles'),
    rects: z.record(z.string().max(40), z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite().min(0), height: z.number().finite().min(0) })),
  }),
]);

function onCmd(e: IpcMainEvent, raw: unknown) {
  const fromCouch = e.sender === couch.webContents;
  const fromResults = e.sender === results.webContents;
  const fromDevices = e.sender === devices.webContents;
  const fromSetup = !!setup && !setup.isDestroyed() && e.sender === setup.webContents;
  if (!fromCouch && !fromResults && !fromDevices && !fromSetup) return;
  const parsed = Cmd.safeParse(raw);
  if (!parsed.success) return console.warn('[couch] dropped invalid IPC payload');
  const cmd = parsed.data;
  if (fromSetup) {
    if (cmd.c === 'obCheck') return void onboarding.checkBrain();
    if (cmd.c === 'obInstall') return void onboarding.installOllama();
    if (cmd.c === 'obDownload') return void onboarding.download();
    if (cmd.c === 'obPermissions') return onboarding.permissions();
    if (cmd.c === 'obAddFolder') return void onboarding.addFolder();
    if (cmd.c === 'obSave') return onboarding.savePermissions(cmd);
    if (cmd.c === 'obAnswer') return void handleText(cmd.text);
    if (cmd.c === 'obSkip') return void onboarding.answer(null);
    if (cmd.c === 'obPrivacy') return showPrivacy();
    if (cmd.c === 'obKeys') return onboarding.saveKeys(cmd.keys);
    return;
  }
  if (fromDevices) {
    if (cmd.c === 'devicesReady') return void pushDeviceList();
    if (cmd.c === 'hideDevices') {
      devices.hide();
      return saveAndApply({ devicesPanel: false });
    }
    if (cmd.c === 'tiles') {
      tileRects.clear();
      for (const [id, r] of Object.entries(cmd.rects)) tileRects.set(id, r);
    }
    return;
  }
  if (fromResults) {
    if (cmd.c === 'talkReady') return emit(results, { t: 'talk', open: chatOpen });
    if (cmd.c === 'cardGone') return void (!chatOpen && results.hide());
    if (cmd.c === 'hit') return results.setIgnoreMouseEvents(!cmd.over);
    if (cmd.c === 'text') return typed(cmd.text);
    if (cmd.c === 'stop') return void workflow.stop();
    if (cmd.c === 'confirm') return workflow.answerConfirm(cmd.id, cmd.yes);
    if (cmd.c === 'pick') return workflow.answerPick(cmd.index);
    if (cmd.c === 'cardAction') {
      const it = cardItems.get(cmd.key);
      if (it?.kind === 'file') void cardAction(it, cmd.action).then((ok) => !ok && say("Can't reach that file anymore."));
      return;
    }
    if (cmd.c === 'undo') {
      const ctx = { requestId: 'undo', userText: '', signal: new AbortController().signal, prev: null, last: [] };
      void fileTools['file.undo']
        .run({}, ctx)
        .then((o) => say(o.say ?? 'Undone.'))
        .catch((err: Error & { line?: string }) => say(err.line ?? "Couldn't undo."))
        .finally(() => emit(results, { t: 'undo', on: false }));
    }
    return;
  }

  // From the couch window: right-click menu and the ✕ button. ✕ quits at once, no speech.
  if (cmd.c === 'menu') return void trayMenu?.popup({ window: couch });
  if (cmd.c === 'quit') return app.quit();

  switch (cmd.c) {
    case 'ready':
      osReducedMotion = cmd.osReducedMotion;
      pushSettings();
      return pushState();
    case 'hit':
      return couch.setIgnoreMouseEvents(!cmd.over);
    case 'drag':
      if (cmd.phase === 'start') {
        drive.dragStart({ x: cmd.x, y: cmd.y });
        emit(couch, { t: 'status', text: pickLine(['Whoa!', 'Hey!', 'Put me down!', 'Wheee!']) });
      }
      else if (cmd.phase === 'move') drive.dragMove({ x: cmd.x, y: cmd.y });
      else {
        const home = drive.dragEnd();
        const same = home?.corner === settings.homeCorner.corner && !home.at && !settings.homeCorner.at && home.displayId === settings.homeCorner.displayId;
        if (home) saveAndApply({ homeCorner: home });
        if (!home) sayKind('dropped');
        else if (!same) emit(couch, { t: 'status', text: line('moved') });
        dockTalk();
      }
      return;
    case 'text':
      return typed(cmd.text);
    case 'mute':
      return setMuted(!settings.muted);
    case 'toggleTalk':
      return showTalk(!chatOpen, !chatOpen);
    case 'mic':
      return onHotkey(); // same as the hotkey: press to talk, press again (or go quiet) to stop
    case 'audio':
      return void handleAudio(cmd.bytes, cmd.mime);
    case 'micError':
      listening = false;
      say('No mic I can use. Type it.');
      showTalk(true);
      return setGuy('idle');
    case 'spoken':
      if (cmd.id === sayId && guy === 'talking') setGuy('idle');
      return;
  }
}

// ---------- settings + tray ----------

function pushSettings() {
  emit(couch, { t: 'settings', reducedMotion: settings.reducedMotion || osReducedMotion, voice: settings.voice, muted: settings.muted });
}

function saveAndApply(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  saveSettings(settings);
  pushSettings();
  buildTray();
  setWake();
}

const MAN = [
  '................',
  '......####......',
  '.....#....#.....',
  '.....#....#.....',
  '.....#....#.....',
  '......####......',
  '.......##.......',
  '...##########...',
  '.......##.......',
  '.......##.......',
  '.......##.......',
  '......#..#......',
  '.....#....#.....',
  '....#......#....',
  '....#......#....',
  '................',
];

function trayIcon() {
  // 16x16 BGRA stickman drawn in code: no image assets. White edge, so he shows on light and dark taskbars.
  const buf = Buffer.alloc(16 * 16 * 4);
  const px = (x: number, y: number, [r, g, b]: number[]) => {
    const i = (y * 16 + x) * 4;
    buf[i] = b;
    buf[i + 1] = g;
    buf[i + 2] = r;
    buf[i + 3] = 255;
  };
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const on = (cx: number, cy: number) => MAN[cy]?.[cx] === '#';
      if (on(x, y)) px(x, y, [29, 27, 25]);
      else if ([-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => on(x + dx, y + dy)))) px(x, y, [255, 250, 240]);
    }
  const img = nativeImage.createFromBitmap(buf, { width: 16, height: 16 });
  return nativeImage.createFromBuffer(img.toPNG());
}

async function checkBrain(announce: boolean) {
  const s = await brainStatus();
  if (s.ok) return void (announce && say(settings.brain === 'ollama' ? 'Local brain is up.' : 'Cloud brain is up.'));
  const lines = {
    'not-installed': "My brain's offline. Install Ollama from ollama.com, then Check brain in the tray.",
    'not-running': "My brain's offline. Start Ollama, then Check brain in the tray.",
    'model-missing': `My brain isn't downloaded. Tray, Brain, Download (${s.size}).`,
    'no-key': 'Cloud brain needs GEMINI_API_KEY in .env. Or switch back to local.',
  };
  say(lines[s.problem]);
}

/** The pull only starts after an explicit yes on a dialog that shows the size. */
async function downloadBrain() {
  const tag = ollamaTag();
  const size = TAG_SIZES[tag] ?? 'several GB';
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Download', 'Not now'],
    defaultId: 1,
    cancelId: 1,
    title: 'Stick brain',
    message: `Download ${tag} (${size}) through Ollama?`,
    detail: 'It runs on this computer. Big download, one time.',
  });
  if (response !== 0) return;
  let shown = -5;
  try {
    await pullModel((f) => {
      const pct = Math.floor(f * 100);
      if (pct >= shown + 5) emit(couch, { t: 'say', id: ++sayId, text: `Downloading my brain... ${(shown = pct)}%` });
    });
    say('Brain downloaded. I can think now.');
  } catch {
    say('Brain download failed. Disk space or network. Try again later.');
  }
}

function chaosMenu() {
  return listDevices()
    .filter((d) => d.adapter === 'sim')
    .map((d) => {
      const c = getChaos(d.id);
      const flip = (k: 'offline' | 'slow' | 'failNext') => () => {
        c[k] = !c[k];
        if (k === 'offline') pushDevice(d.id, c.offline ? {} : simState(d.id), !c.offline);
        buildTray();
      };
      return {
        label: d.name,
        submenu: [
          { label: 'Offline', type: 'checkbox' as const, checked: c.offline, click: flip('offline') },
          { label: 'Slow response', type: 'checkbox' as const, checked: c.slow, click: flip('slow') },
          { label: 'Fail next command', type: 'checkbox' as const, checked: c.failNext, click: flip('failNext') },
        ],
      };
    });
}

/** Turning it on is spelled out once. Turning it off is instant. */
async function setFullControl(on: boolean) {
  if (on) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Turn on', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Full control',
      message: 'Let Stick act on this PC without asking first?',
      detail:
        'He will run commands, move files to the Recycle Bin, send messages, install and click on his own.\n\nHe reads web pages and messages while he works. A malicious one could try to trick him, and with this on there is no question in between.\n\nHe still asks before permanent deletes, sending files or secrets out, unlocking doors and spending money. He never uses administrator rights, and passwords are yours to type. Requests from the watch always ask.',
    });
    if (response !== 0) on = false;
  }
  saveAndApply({ fullControl: on });
}

function setBrain(brain: Settings['brain']) {
  saveAndApply({ brain });
  setProvider(brain);
  void checkBrain(true);
}

let trayMenu: Menu | null = null; // also shown on a right-click on the guy

function buildTray() {
  tray ??= new Tray(trayIcon());
  const found = workflow.lastItems().filter((i) => i.kind === 'found');
  const schedules = listSchedules();
  const devs = listDevices();
  const menu: MenuItemConstructorOptions[] = [
    {
      label: settings.brain === 'ollama' ? 'Brain: Local Ollama' : 'Brain: Cloud Gemini API',
      submenu: [
        { label: 'Local (Ollama)', type: 'radio', checked: settings.brain === 'ollama', click: () => setBrain('ollama') },
        { label: 'Cloud (Gemini API)', type: 'radio', checked: settings.brain === 'gemini', click: () => setBrain('gemini') },
        { type: 'separator' },
        { label: 'Check brain', click: () => void checkBrain(true) },
        { label: `Download ${ollamaTag()} (${TAG_SIZES[ollamaTag()] ?? 'several GB'})`, enabled: settings.brain === 'ollama', click: () => void downloadBrain() },
      ],
    },
    { label: 'Full control (act without asking)', type: 'checkbox', checked: settings.fullControl, click: (i) => void setFullControl(i.checked) },
    { label: 'Use voice', type: 'checkbox', checked: settings.voice, click: (i) => saveAndApply({ voice: i.checked }) },
    { label: 'Mute his voice', type: 'checkbox', checked: settings.muted, click: (i) => setMuted(i.checked) },
    { label: 'Speak file names', type: 'checkbox', checked: settings.speakFileNames, click: (i) => saveAndApply({ speakFileNames: i.checked }) },
    {
      label: 'Allowed folders',
      submenu: [
        ...settings.roots.map((r) => ({
          label: r,
          type: 'checkbox' as const,
          checked: true,
          click: () => {
            saveAndApply({ roots: settings.roots.filter((x) => x !== r) });
            startFiles();
          },
        })),
        { type: 'separator' },
        { label: 'Add folder...', click: () => void addFolder() },
      ],
    },
    {
      label: 'Devices',
      submenu: [
        {
          label: 'Devices panel',
          type: 'checkbox',
          checked: settings.devicesPanel,
          click: (i) => {
            saveAndApply({ devicesPanel: i.checked });
            if (i.checked) {
              devices.showInactive();
              void pushDeviceList();
            } else devices.hide();
          },
        },
        { label: 'Look for devices on my network', enabled: settings.lanDiscovery, click: () => runSteps('look for devices', [{ tool: 'device.discover', args: {} }]) },
        {
          label: 'Add a found device',
          enabled: found.length > 0,
          submenu: found.map((f) => ({ label: `${f.title} (${f.detail})`, click: () => runSteps('add device', [{ tool: 'device.add', args: { ref: f.id, name: f.title.slice(0, 40) } }]) })),
        },
        {
          label: 'Remove a device',
          enabled: devs.length > 0,
          submenu: devs.map((d) => ({ label: d.name, click: () => runSteps('remove device', [{ tool: 'device.remove', args: { device: d.name } }]) })),
        },
        {
          label: 'Sim home',
          type: 'checkbox',
          checked: settings.simHome,
          click: (i) => {
            saveAndApply({ simHome: i.checked });
            setSimVisible(i.checked);
            void pushDeviceList();
          },
        },
        { label: 'Sim chaos', submenu: chaosMenu() },
      ],
    },
    {
      label: 'Scheduled items',
      submenu: schedules.length
        ? schedules.map((x) => ({ label: `Cancel: ${x.label}`.slice(0, 80), click: () => (cancelSchedule(x.id), say('Cancelled.'), buildTray()) }))
        : [{ label: 'Nothing scheduled', enabled: false }],
    },
    {
      label: 'Shortcuts',
      submenu: settings.shortcuts.length
        ? settings.shortcuts.map((st) => ({ label: `${st.tool} ${Object.values(st.args).join(' ')}`.slice(0, 60), click: () => runSteps(st.tool, [st as Step]) }))
        : [{ label: 'None yet', enabled: false }],
    },
    { label: 'Where is he?', click: summon },
    {
      label: 'Move him to bottom-right',
      click: () => {
        saveAndApply({ homeCorner: { corner: 'br' } });
        drive.parkHome();
        dockTalk();
        summon();
      },
    },
    { label: 'Names I should get right...', click: () => spawn('notepad.exe', [peopleFile()], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref() },
    { label: 'What I learned', click: () => showCard('What I learned', learnedSummary()) },
    { label: 'Show chat', type: 'checkbox', checked: chatOpen, click: (i) => showTalk(i.checked, i.checked) },
    { label: 'Dim screen', click: () => dim(60) },
    { label: 'Undim screen', click: () => dim(0) },
    { type: 'separator' },
    { label: 'Listen for "hey couch"', type: 'checkbox', checked: settings.wakeWord, enabled: settings.voice, click: (i) => saveAndApply({ wakeWord: i.checked }) },
    { label: 'Pause listening', type: 'checkbox', checked: settings.pauseListening, click: (i) => saveAndApply({ pauseListening: i.checked }) },
    {
      label: 'Change hotkey',
      submenu: HOTKEYS.map((k) => ({
        label: k,
        type: 'radio' as const,
        checked: settings.hotkey === k,
        click: () => {
          saveAndApply({ hotkey: k });
          registerHotkey();
        },
      })),
    },
    { label: 'Reduced motion', type: 'checkbox', checked: settings.reducedMotion, click: (i) => saveAndApply({ reducedMotion: i.checked }) },
    { type: 'separator' },
    { label: 'What leaves this machine', click: showPrivacy },
    { label: 'AI keys and setup...', click: () => onboarding.startOnboarding() },
    { label: 'Connect a watch...', click: () => void connectWatch() },
    ...(watchToken() ? [{ label: 'Turn the watch off', click: () => (saveAndApply({ watch: false }), stopWatchRemote()) }] : []),
    { label: 'Forget me', click: () => void doForgetMe() },
    { label: 'About', click: about },
    { label: 'Quit', click: () => app.quit() },
  ];
  trayMenu = Menu.buildFromTemplate(menu);
  tray.setContextMenu(trayMenu);
  // Rebuild so "Add a found device" and "Scheduled items" stay current.
  tray.removeAllListeners('right-click');
  tray.removeAllListeners('click');
  tray.on('click', summon);
  tray.on('right-click', () => buildTray());
}

// ---------- security ----------

function lockDown() {
  // Mic only for our own pages, audio only, and only while "Use voice" is on. Everything else: no.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const audioOnly =
      permission === 'media' &&
      'mediaTypes' in details &&
      (details.mediaTypes ?? []).length > 0 &&
      (details.mediaTypes ?? []).every((t) => t === 'audio');
    cb(audioOnly && settings.voice && wc === couch.webContents && isAppUrl(details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler(
    (wc, permission, origin) => permission === 'media' && settings.voice && wc === couch?.webContents && origin === appOrigin(),
  );
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-redirect', (e) => e.preventDefault());
    wc.on('will-attach-webview', (e) => e.preventDefault());
    // Only the "get a key" links in setup open, and only in the user's own browser.
    wc.setWindowOpenHandler(({ url }) => {
      if (KEY_PAGES.some((k) => url.startsWith(k))) void shell.openExternal(url);
      return { action: 'deny' };
    });
  });
}

const KEY_PAGES = ['https://aistudio.google.com/apikey', 'https://elevenlabs.io/app/settings/api-keys', 'https://serpapi.com/manage-api-key', 'https://www.browserbase.com/settings'];

// ---------- watch remote (docs/WATCH.md) ----------

const watchToken = () => {
  const t = process.env.COUCH_WATCH_TOKEN ?? '';
  return settings.watch && t.length >= 16 ? t : '';
};

function stopWatchRemote() {
  for (const s of watchServers.splice(0)) s.closeAllConnections(), s.close();
}

async function startWatchRemote() {
  stopWatchRemote();
  const run = (text: string) => forWatch(() => (isQuit(text) ? say("Can't quit from the watch. Use the tray.") : handleText(text))); // it could not reopen him
  const html = readFileSync(join(app.getAppPath(), 'electron', 'watch.html'), 'utf8');
  const tls = await watchCert(app.getPath('userData'));
  if (!watchToken()) return; // switched off meanwhile
  watchServers = startWatch(
    {
      token: watchToken(),
      html,
      busy: workflow.busy,
      showPin: (pin) => {
        summon();
        say(`Watch code: ${pin.split('').join(' ')}. Type it on the watch.`);
      },
      run,
      // Same rule as the couch mic: voice off means no audio leaves the machine.
      hear: async (bytes, mime) => {
        if (!settings.voice || !sttReady()) return { reply: ['Voice is off on the PC. Use the keyboard.'] };
        let text: string;
        try {
          text = (await transcribe(bytes, mime)).trim().slice(0, 300);
        } catch (e) {
          console.error('[couch] watch stt failed:', e instanceof Error ? e.name : 'unknown');
          return { reply: ["Couldn't hear that. Try again."] };
        }
        return { heard: text, ...(await run(text)) };
      },
      confirm: (id, yes) => forWatch(() => workflow.answerConfirm(id, yes)),
    },
    tls,
  );
}

/** Tray, "Connect a watch": makes the secret by itself, so nobody has to edit a file. */
async function connectWatch() {
  if ((process.env.COUCH_WATCH_TOKEN ?? '').length < 16) onboarding.putEnv({ COUCH_WATCH_TOKEN: randomBytes(24).toString('hex') });
  saveAndApply({ watch: true });
  if (!watchServers.length) await startWatchRemote();
  const ip = lanAddress();
  showCard('Connect a watch', ip
    ? `1. Put the watch on the same Wi-Fi as this PC.\n2. If Windows asks about the network, choose Allow.\n3. On the watch, open Samsung Internet and go to\n\nhttp://${ip}:8787\n\n4. Type the 4-digit code that I show here.\n5. Tap the text box, tap the keyboard's mic, and talk.\n\nA phone works the same way.`
    : 'This PC is not on a Wi-Fi or home network. Connect it first, then try again.');
}

// ---------- demo run (for recording): COUCH_DEMO=<file>, one request per line, "#wait N" pauses N seconds ----------

const demoT0 = Date.now();
const demoLog = (rec: object) => process.env.COUCH_DEMO && appendFileSync(`${process.env.COUCH_DEMO}.log.jsonl`, JSON.stringify({ t: Date.now() - demoT0, ...rec }) + '\n');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runDemo(file: string) {
  powerSaveBlocker.start('prevent-display-sleep'); // an idle laptop locks mid-recording otherwise
  for (const text of readFileSync(file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (text.startsWith('#wait ')) {
      await sleep(Number(text.slice(6)) * 1000);
      continue;
    }
    demoLog({ ask: text });
    await handleText(text);
    demoLog({ done: text });
    await sleep(5000); // let him finish talking
  }
}

// ---------- boot ----------

// One Couch at a time: a second launch just brings the first one forward.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.setAppUserModelId('tech.couch.app'); // taskbar says Couch, not Electron
app.on('second-instance', () => couch && summon());

function status(text: string) {
  for (const w of [couch, results]) emit(w, { t: 'status', text });
}

app.whenReady().then(() => {
  settings = loadSettings();
  const userData = app.getPath('userData');
  void initMemory(userData).then((note) => note && say(note)); // edges 46-47: one line, then carry on
  initLearn(userData);
  initPeople(userData);
  setProvider(settings.brain); // only the user's choice; failures never switch it
  setRateLimitHook((s) => rt.progress(`Cloud brain wants a breather. ${s} seconds.`));
  initRegistry(userData);
  setSimVisible(settings.simHome);
  initSim(userData, (id, s) => devices && pushDevice(id, s));
  onDeviceState((id, s) => pushDevice(id, s));
  Object.assign(rt, {
    userData,
    settings: () => settings,
    say: (t: string) => say(t),
    progress: status,
    status, // shown, never spoken: only results are
    full: () => settings.fullControl && !watchOut,
    watch: () => !!watchOut,
    redock: dockTalk,
    working: (on: boolean) => {
      agentBusy = on;
      emit(results, { t: 'working', on });
      pushState();
    },
    hideFromShots: (on: boolean) => {
      for (const w of [couch, results]) w.setContentProtection(on);
    },
    ask: workflow.ask,
    raise: () => couch.moveTop(),
    runScheduled: workflow.runScheduled,
  });
  onboarding.initOnboarding({ win: setupWindow, settings: () => settings, save: saveAndApply, say: (t) => say(t), done: startFiles });
  lockDown();
  ipcMain.on('cmd', onCmd);
  createCouch();
  createTalk();
  createDevices();
  workflow.initWorkflow({
    say: (t) => say(t),
    progress: (t) => rt.progress(t),
    thinking: () => setGuy('thinking'),
    idle: () => void ((guy === 'thinking' || guy === 'delivering') && setGuy('idle')),
    sulk,
    cards: (items, picking, show) => {
      setNo++;
      for (const it of items) cardItems.set(`${setNo}:${it.id}`, it);
      while (cardItems.size > 200) cardItems.delete(cardItems.keys().next().value!);
      if (show) peek();
      const cards: CardItem[] = items.map(({ id, kind, title, detail, snippet, cloud, data }) => ({
        id,
        key: `${setNo}:${id}`,
        kind,
        title,
        detail,
        snippet,
        cloud,
        // Video thumbnails come straight from YouTube's image host, built from the id (never a URL from a result).
        thumb: (kind === 'video' || kind === 'song') && /^[\w-]{11}$/.test(String(data.videoId)) ? `https://i.ytimg.com/vi/${String(data.videoId)}/mqdefault.jpg` : undefined,
      }));
      emit(results, { t: 'cards', items: cards, picking });
    },
    card: (title, body, show) => {
      if (show) showCard(title, body);
      else emit(results, { t: 'card', title, body }); // kept in the chat, nothing pops up
      if (title === 'Copied' || title === 'Moved') {
        emit(results, { t: 'undo', on: true });
        if (undoTimer) clearTimeout(undoTimer);
        undoTimer = setTimeout(() => emit(results, { t: 'undo', on: false }), 10 * 60_000);
      }
    },
    confirm: (id, info) => {
      if (watchOut) watchAsked(), (watchOut.confirm = { id, summary: info.source === '-' ? info.action : `${info.action}: ${info.source}` });
      peek(); // it does not take the keyboard: the user may be typing somewhere
      emit(results, { t: 'confirm', id, ...info });
    },
    closeConfirm: () => emit(results, { t: 'closeConfirm' }),
    offerShortcut: (step) => {
      if (settings.shortcuts.some((x) => x.tool === step.tool)) return;
      saveAndApply({ shortcuts: [...settings.shortcuts, step].slice(-5) });
      say('You do that a lot around now. Made you a shortcut in the tray.');
    },
    showTarget: (t) => {
      if (t.kind === 'devicePanelTile' && !devices.isVisible()) {
        devices.showInactive();
        void pushDeviceList();
      }
    },
  });
  drive.initDrive(couch, {
    windowRect: (kind, id) => {
      if (kind === 'playerWindow') return playerBounds();
      if (kind === 'devicePanelTile') {
        if (!devices.isVisible()) return null;
        const c = devices.getContentBounds();
        const r = id ? tileRects.get(id) : undefined;
        return r ? ({ x: Math.round(c.x + r.x), y: Math.round(c.y + r.y), width: Math.round(r.width), height: Math.round(r.height) } satisfies Rectangle) : devices.getBounds();
      }
      return null; // his dialogue is where he lives: nothing to walk to
    },

    home: () => settings.homeCorner,
    reducedMotion: () => settings.reducedMotion || osReducedMotion,
    onPhase: (p) => {
      phase = p;
      if (p === 'idle' && (guy === 'delivering' || guy === 'thinking')) guy = 'idle';
      pushState();
    },
    onPoint: (at) => emit(couch, { t: 'point', at }),
    onMotion: (m) => emit(couch, { t: 'motion', ...m }),
    say: (t) => say(t),
  });
  drive.parkHome();
  // Where is the mouse? Looked up 15 times a second. Electron's own way (forward: true) puts a hook on every mouse move of
  // the whole PC, so the mouse of the user stutters whenever this process is busy.
  setInterval(() => {
    const at = screen.getCursorScreenPoint();
    for (const w of [couch, results]) {
      if (w.isDestroyed() || !w.isVisible()) continue;
      const b = w.getBounds();
      const inside = at.x >= b.x && at.y >= b.y && at.x < b.x + b.width && at.y < b.y + b.height;
      if (inside) emit(w, { t: 'mouse', x: at.x - b.x, y: at.y - b.y });
      else if (mouseIn.has(w)) emit(w, { t: 'mouse', x: -1, y: -1 });
      if (inside) mouseIn.add(w);
      else mouseIn.delete(w);
    }
  }, 66).unref();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(ev as 'display-added', dockTalk);
  buildTray();
  registerHotkey();
  setGuy('idle');
  // What he says before his page has loaded would be lost.
  couch.webContents.once('did-finish-load', () => {
    summon();
    keyNotices();
    void checkBrain(false);
    setWake();
  });
  startSchedules();
  if (settings.onboarded || settings.roots.length) startFiles(); // folders were picked already, even if the questions were skipped
  else onboarding.startOnboarding(); // the index waits for the folder consent
  setTimeout(() => void warmUp(), 1500);
  void cleanupSessions();
  if (process.env.COUCH_DEMO) void runDemo(process.env.COUCH_DEMO);
  // Real devices have no push channel here: refresh the panel every 15 s while it is visible.
  setInterval(() => devices.isVisible() && listDevices().some((d) => d.adapter !== 'sim') && void pushDeviceList(), 15_000).unref();
  if (watchToken()) void startWatchRemote();
});

app.on('before-quit', () => {
  quitting = true;
  stopWake();
  drive.cancelAll();
  void closeMemory();
  void flushTrace();
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
