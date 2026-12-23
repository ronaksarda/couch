import { contextBridge, ipcRenderer } from 'electron';

export type GuyState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'talking'
  | 'delivering'
  | 'asleep'
  | 'sulking'
  | 'departing'
  | 'driving'
  | 'arriving'
  | 'working'
  | 'returning'
  | 'parking'
  | 'held'
  | 'falling'
  | 'crawling';

/** A result card as the renderer sees it: labels only, never paths or URLs. */
export type CardItem = { id: string; key: string; kind: string; title: string; detail: string; snippet?: string; cloud?: boolean; thumb?: string };
export type DeviceView = { id: string; name: string; room?: string; kind: string; adapter: string; state: Record<string, boolean | number | string>; online: boolean };
export type Rect = { x: number; y: number; width: number; height: number };

/** Main to renderer. */
export type CouchEvent =
  | { t: 'state'; state: GuyState }
  | { t: 'motion'; vel: number; accel: number; facing: 1 | -1 }
  /** Where to point, in window coordinates. Null: arm down. */
  | { t: 'point'; at: { x: number; y: number } | null }
  /** What he is doing right now: shown at once, never spoken or queued. */
  | { t: 'status'; text: string }
  | { t: 'say'; id: number; text: string }
  /** null: the voice service has nothing, so Windows' own voice reads the line. */
  | { t: 'audio'; id: number; bytes: Uint8Array | null }
  | { t: 'stopAudio' }
  | { t: 'listen'; on: boolean }
  | { t: 'you'; text: string }
  | { t: 'working'; on: boolean }
  | { t: 'dock'; side: 'left' | 'right'; tail: boolean }
  /** The chat is open. Closed: his lines show in the small balloon over his head. */
  | { t: 'talk'; open: boolean }
  | { t: 'openInput' }
  /** Where the mouse is inside this window; -1 = it left. */
  | { t: 'mouse'; x: number; y: number }
  | { t: 'settings'; reducedMotion: boolean; voice: boolean; muted: boolean }
  | { t: 'card'; title: string; body: string }
  | { t: 'confirm'; id: string; action: string; source: string; dest: string; size: string; image?: string }
  | { t: 'closeConfirm' }
  | { t: 'cards'; items: CardItem[]; picking: boolean }
  | { t: 'undo'; on: boolean }
  | { t: 'devices'; list: DeviceView[] }
  | { t: 'device'; id: string; state: Record<string, boolean | number | string>; online: boolean }
  | { t: 'obStep'; step: 0 | 1 | 2 | 3 }
  | { t: 'obBrain'; status: 'ok' | 'not-installed' | 'not-running' | 'model-missing' | 'no-key'; provider: 'ollama' | 'gemini'; tag: string; size: string }
  | { t: 'obProgress'; pct: number }
  | { t: 'obSettings'; roots: { path: string; checked: boolean }[]; voice: boolean; simHome: boolean; lanDiscovery: boolean; cloud: boolean; sendFileNames: boolean; sendFileContents: boolean; fullControl: boolean }
  | { t: 'obFolder'; path: string }
  | { t: 'obQuestion'; index: number; text: string }
  | { t: 'obKeys'; set: Record<string, boolean> }; // which keys exist: never their values

/** Renderer to main. Main zod-validates every one of these. */
export type CouchCommand =
  | { c: 'ready'; osReducedMotion: boolean }
  | { c: 'hit'; over: boolean }
  | { c: 'drag'; phase: 'start' | 'move' | 'end'; x: number; y: number }
  | { c: 'text'; text: string }
  | { c: 'audio'; bytes: Uint8Array; mime: string }
  | { c: 'micError' }
  | { c: 'mic' }
  /** The one card that was up is answered, read or closed. */
  | { c: 'cardGone' }
  | { c: 'toggleTalk' }
  | { c: 'mute' }
  | { c: 'talkReady' }
  | { c: 'stop' }
  | { c: 'spoken'; id: number }
  | { c: 'confirm'; id: string; yes: boolean }
  | { c: 'pick'; index: number }
  | { c: 'cardAction'; key: string; action: 'open' | 'reveal' | 'copyPath' }
  | { c: 'undo' }
  | { c: 'menu' }
  | { c: 'quit' }
  | { c: 'devicesReady' }
  | { c: 'hideDevices' }
  | { c: 'tiles'; rects: Record<string, Rect> }
  | { c: 'obCheck' }
  | { c: 'obInstall' }
  | { c: 'obDownload' }
  | { c: 'obPermissions' }
  | { c: 'obAddFolder' }
  | { c: 'obSave'; roots: string[]; voice: boolean; simHome: boolean; lanDiscovery: boolean; sendFileNames: boolean; sendFileContents: boolean; fullControl: boolean }
  | { c: 'obAnswer'; text: string }
  | { c: 'obSkip' }
  | { c: 'obPrivacy' }
  | { c: 'obKeys'; keys: Record<string, string> };

const api = {
  send: (cmd: CouchCommand) => ipcRenderer.send('cmd', cmd),
  on: (cb: (e: CouchEvent) => void) => {
    ipcRenderer.on('evt', (_e, ev: CouchEvent) => cb(ev));
  },
};

export type CouchApi = typeof api;

contextBridge.exposeInMainWorld('couch', api);
