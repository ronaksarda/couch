import { screen, type BrowserWindow, type Point, type Rectangle } from 'electron';
import type { Corner } from './settings';

export type Target =
  | { kind: 'home' }
  | { kind: 'screenPoint'; x: number; y: number }
  | { kind: 'resultsWindow' }
  | { kind: 'devicePanelTile'; id: string }
  | { kind: 'playerWindow' }
  | { kind: 'rect'; rect: Rectangle };

export type Phase = 'idle' | 'departing' | 'driving' | 'arriving' | 'working' | 'returning' | 'parking' | 'held' | 'falling' | 'crawling';

export interface Motion {
  vel: number; // horizontal screen px/s, signed
  accel: number;
  facing: 1 | -1;
}

export type Home = { corner: Corner; displayId?: number; at?: Point };

export interface DriveDeps {
  windowRect(kind: 'resultsWindow' | 'playerWindow' | 'devicePanelTile', id?: string): Rectangle | null;
  /** at: where on that screen, as a share of the free room. Without it he stands in the corner. */
  home(): Home;
  reducedMotion(): boolean;
  onPhase(p: Phase): void;
  onMotion(m: Motion): void;
  say(text: string): void;
  /** Where to point, in window coordinates. Null: arm down. */
  onPoint(p: Point | null): void;
}

export class Cancelled extends Error {}

export const SPEED_CAP = 900;
export const MIN_T = 0.6;
export const MAX_T = 2.5;
const STUCK_S = 3;
const CRAWL_SPEED = 260; // px/s at the fastest
const GRAVITY = 2600;
/** Dropped this close to a corner, he snaps into it. */
const NEAR = 60;
/** Let go while moving this fast (px/s): that was a throw. */
const THROWN = 1400;
const MARGIN = 8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Smoothstep peaks at 1.5x the average speed, so this keeps the peak near the cap.
export const duration = (dist: number) => clamp((1.5 * dist) / SPEED_CAP, MIN_T, MAX_T);

// Cubic Hermite on one axis: start at p0 with velocity v0, stop at p1 with velocity 0.
// v0 = 0 gives ease-in-out; v0 != 0 lets a retarget bleed off the current speed smoothly.
export function hermite(p0: number, v0: number, p1: number, T: number, t: number): { p: number; v: number } {
  const s = clamp(t / T, 0, 1);
  const s2 = s * s;
  const s3 = s2 * s;
  const p = (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * T * v0 + (-2 * s3 + 3 * s2) * p1;
  const v = ((6 * s2 - 6 * s) * p0 + (-6 * s2 + 6 * s) * p1) / T + (3 * s2 - 4 * s + 1) * v0;
  return { p, v };
}

export function cornerPoint(area: Rectangle, corner: Corner, w: number, h: number): Point {
  return {
    x: corner.endsWith('l') ? area.x + MARGIN : area.x + area.width - w - MARGIN,
    y: corner.startsWith('t') ? area.y + MARGIN : area.y + area.height - h - MARGIN,
  };
}

export function nearestCorner(area: Rectangle, center: Point): Corner {
  const top = center.y < area.y + area.height / 2;
  const left = center.x < area.x + area.width / 2;
  return `${top ? 't' : 'b'}${left ? 'l' : 'r'}` as Corner;
}

let win: BrowserWindow;
let deps: DriveDeps;
let W = 0;
let H = 0;

let pos: Point = { x: 0, y: 0 };
let vel: Point = { x: 0, y: 0 };
let facing: 1 | -1 = -1;
let phase: Phase = 'idle';
let errandId = 0;

interface Segment {
  target: Target;
  p0: Point;
  v0: Point;
  p1: Point;
  T: number;
  start: number;
  resolve(): void;
  reject(e: Error): void;
}
let seg: Segment | null = null;
let timer: NodeJS.Timeout | null = null;

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function place(p: Point) {
  // Always pass the same width/height: on mixed-DPI setups setPosition alone lets Windows drift the size.
  win.setBounds({ x: Math.round(p.x), y: Math.round(p.y), width: W, height: H });
}

function clampToWork(p: Point): Point {
  const area = screen.getDisplayMatching({ x: Math.round(p.x), y: Math.round(p.y), width: W, height: H }).workArea;
  return { x: clamp(p.x, area.x, area.x + area.width - W), y: clamp(p.y, area.y, area.y + area.height - H) };
}

function beside(r: Rectangle): Point {
  // Park against the left edge of the rect, bottoms aligned; flip right if there is no room.
  const area = screen.getDisplayMatching(r).workArea;
  const x = r.x - W >= area.x ? r.x - W : r.x + r.width;
  return { x, y: r.y + r.height - H };
}

// Where the stickman's shoulder is in the window, and how far his hand reaches (drawn in src/stick.ts).
const SHOULDER = { x: 120, y: 138 };
const REACH = 32;

/** Stand next to a control, on its left if there is room, with the hand at its edge and the control itself uncovered. */
export function reachFor(r: Rectangle, area = screen.getDisplayMatching(r).workArea): Point {
  const left = r.x - 4 - REACH - SHOULDER.x;
  return { x: left >= area.x ? left : r.x + r.width + 4 + REACH - SHOULDER.x, y: r.y + r.height / 2 - SHOULDER.y };
}

/** Is there a real window to drive to? */
export function targetVisible(t: Target): boolean {
  return t.kind === 'home' || t.kind === 'screenPoint' || t.kind === 'rect' || deps.windowRect(t.kind, 'id' in t ? t.id : undefined) !== null;
}

function outing(): Point {
  const home = resolveTarget({ kind: 'home' });
  const area = screen.getDisplayNearestPoint(home).workArea;
  const away = Math.min(420, area.width / 3);
  const left = home.x - away >= area.x;
  return { x: left ? home.x - away : home.x + away, y: home.y };
}

function resolveTarget(t: Target): Point {
  let p: Point | null = null;
  switch (t.kind) {
    case 'home': {
      const h = deps.home();
      const d = screen.getAllDisplays().find((x) => x.id === h.displayId) ?? screen.getPrimaryDisplay();
      const a = d.workArea;
      p = h.at ? { x: a.x + h.at.x * (a.width - W), y: a.y + h.at.y * (a.height - H) } : cornerPoint(a, h.corner, W, H);
      break;
    }
    case 'screenPoint':
      // Sit just left of the point so the arm reaches it; flip side near the left edge.
      p = beside({ x: t.x, y: t.y - H / 2, width: 1, height: H });
      break;
    case 'rect':
      p = reachFor(t.rect);
      break;
    case 'devicePanelTile': {
      const r = deps.windowRect('devicePanelTile', t.id);
      p = r && beside(r);
      break;
    }
    default: {
      const r = deps.windowRect(t.kind);
      p = r && beside(r);
    }
  }
  // Hidden target (popup not open yet, device panel closed): still head out a little way from home,
  // so every errand is a visible trip instead of the couch sitting still.
  p = clampToWork(p ?? outing());
  return p;
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

function finish(err?: Error) {
  const s = seg;
  seg = null;
  stopTimer();
  vel = { x: 0, y: 0 };
  deps.onMotion({ vel: 0, accel: 0, facing });
  if (s) err ? s.reject(err) : s.resolve();
}

function tick() {
  if (!seg) return stopTimer();
  const now = Date.now();
  const t = (now - seg.start) / 1000;
  const x = hermite(seg.p0.x, seg.v0.x, seg.p1.x, seg.T, t);
  const y = hermite(seg.p0.y, seg.v0.y, seg.p1.y, seg.T, t);
  const accel = (x.v - vel.x) * 60;
  pos = { x: x.p, y: y.p };
  vel = { x: x.v, y: y.v };
  if (Math.abs(vel.x) > 20) facing = vel.x > 0 ? 1 : -1;
  place(pos);
  deps.onMotion({ vel: vel.x, accel, facing });
  if (t < seg.T) return;
  const b = win.getBounds();
  if (Math.abs(b.x - seg.p1.x) <= 2 && Math.abs(b.y - seg.p1.y) <= 2) return finish();
  if (t > seg.T + STUCK_S) {
    // The OS keeps refusing the move. Jump straight there.
    place(seg.p1);
    pos = { ...seg.p1 };
    deps.say('Ugh, shortcut.');
    finish();
  }
}

export function initDrive(w: BrowserWindow, d: DriveDeps) {
  win = w;
  deps = d;
  [W, H] = w.getSize();
  const b = w.getBounds();
  pos = { x: b.x, y: b.y };
  const onDisplays = () => {
    if (seg) {
      // Monitor added, removed or rescaled mid-drive: re-aim from where we are now.
      seg.p0 = { ...pos };
      seg.v0 = { ...vel };
      seg.p1 = resolveTarget(seg.target);
      seg.T = duration(Math.hypot(seg.p1.x - pos.x, seg.p1.y - pos.y));
      seg.start = Date.now();
    } else if (phase === 'idle') {
      pos = resolveTarget({ kind: 'home' });
      place(pos);
    }
  };
  screen.on('display-added', onDisplays);
  screen.on('display-removed', onDisplays);
  screen.on('display-metrics-changed', onDisplays);
}

export async function driveTo(target: Target, pace: 'walk' | 'quick' | 'crawl' = 'walk'): Promise<void> {
  if (seg) {
    // Retarget mid-drive: keep current velocity so the Hermite curve brakes and turns smoothly.
    const keep = { ...vel };
    finish(new Cancelled());
    vel = keep;
  }
  const p1 = resolveTarget(target);
  if (deps.reducedMotion()) {
    // No driving animation: fade out, jump, fade in, 150 ms total.
    for (let o = 1; o >= 0; o -= 0.25) (win.setOpacity(o), await delay(15));
    pos = p1;
    place(pos);
    for (let o = 0; o <= 1; o += 0.25) (win.setOpacity(o), await delay(15));
    return;
  }
  const dist = Math.hypot(p1.x - pos.x, p1.y - pos.y);
  if (dist < 2 && Math.hypot(vel.x, vel.y) < 1) return;
  const T = pace === 'crawl' ? clamp((1.5 * dist) / CRAWL_SPEED, 1, 9) : pace === 'quick' ? clamp(duration(dist) / 2, 0.25, 0.9) : duration(dist);
  return new Promise<void>((resolve, reject) => {
    seg = { target, p0: { ...pos }, v0: { ...vel }, p1, T, start: Date.now(), resolve, reject };
    timer ??= setInterval(tick, 1000 / 60);
  });
}

function setPhase(p: Phase) {
  phase = p;
  deps.onPhase(p);
}

/** Where he stands when he has nothing to do. His dialogue is placed from here, so it stays put while he walks. */
export const homeBounds = (): Rectangle => ({ ...resolveTarget({ kind: 'home' }), width: W, height: H });

export const couchBounds = (): Rectangle => ({ x: Math.round(pos.x), y: Math.round(pos.y), width: W, height: H });

/** Drive out, do `action` (at least 700 ms of working), drive home, park. A newer errand or a drag cancels this one. */
/**
 * Drive out, do `action`, drive home. Returns as soon as the action is done and he has arrived:
 * the trip home runs on its own, so the answer never waits for parking.
 * early = start the action while driving (searches): results don't wait for the couch either.
 * A newer errand or a drag cancels this one.
 */
export async function errand(target: Target, action: () => unknown, early = false): Promise<void> {
  const id = ++errandId;
  const moving = phase === 'driving' || phase === 'returning' || phase === 'departing';
  const live = () => {
    if (id !== errandId) throw new Cancelled();
  };
  let failure: unknown = null;
  let acted = false;
  const act = () =>
    Promise.resolve()
      .then(action)
      .catch((e) => (failure = e))
      .then(() => (acted = true));
  const work = early ? act() : null;
  try {
    if (target.kind !== 'home') {
      if (!moving) {
        setPhase('departing');
        await delay(300);
        live();
      }
      setPhase('driving');
      await driveTo(target);
      live();
      setPhase('arriving');
      await delay(200);
      live();
    }
    setPhase('working');
    await Promise.all([work ?? act(), delay(500)]);
    live();
    if (target.kind !== 'home') void goHome(id);
    else setPhase('idle');
  } catch (e) {
    // Cancelled before the action finished (drag, newer errand): the caller must not report success.
    if (!(e instanceof Cancelled)) {
      setPhase('idle');
      throw e;
    }
    if (work) await work; // a search that already started still finishes
    if (!acted) throw e;
  }
  if (failure) throw failure;
}

/** Agent loop: walk to a control and point at it. A drag or a newer errand cancels, which stops the whole task. */
export async function visit(rect: Rectangle): Promise<void> {
  const id = ++errandId;
  deps.onPoint(null);
  win.setIgnoreMouseEvents(true); // the click must land on the app behind him
  setPhase('driving');
  await driveTo({ kind: 'rect', rect }, 'quick');
  if (id !== errandId) throw new Cancelled();
  const x = clamp(pos.x + SHOULDER.x, rect.x, rect.x + rect.width);
  facing = x >= pos.x + SHOULDER.x ? 1 : -1;
  deps.onMotion({ vel: 0, accel: 0, facing });
  deps.onPoint({ x: x - pos.x, y: rect.y + rect.height / 2 - pos.y });
  setPhase('working');
}

/** The agent loop is over: arm down, walk home, after staying put for a while if he is showing something. */
export function leave(stayMs = 0) {
  const id = errandId;
  setTimeout(() => {
    if (id !== errandId) return; // dragged, or already on a newer errand
    deps.onPoint(null);
    if (phase === 'working') void goHome(id);
  }, stayMs);
}

async function goHome(id: number, crawl = false) {
  try {
    setPhase(crawl ? 'crawling' : 'returning');
    await driveTo({ kind: 'home' }, crawl ? 'crawl' : 'walk');
    if (id !== errandId) return;
    setPhase('parking');
    await delay(300);
    if (id === errandId) setPhase('idle');
  } catch {
    // a newer errand took over the couch
  }
}

/** Stop everything where it is (drag start, quit). */
export function cancelAll() {
  errandId++;
  deps?.onPoint(null);
  if (seg) finish(new Cancelled());
  if (phase !== 'idle') setPhase('idle');
}

let dragFrom: { mouse: Point; couch: Point } | null = null;
let dragAt = 0;

export function dragStart(mouse: Point) {
  cancelAll();
  dragFrom = { mouse, couch: { ...pos } };
  dragAt = Date.now();
  setPhase('held');
}

export function dragMove(mouse: Point) {
  if (!dragFrom) return;
  const x = dragFrom.couch.x + mouse.x - dragFrom.mouse.x;
  const now = Date.now();
  // How fast he is being swung, smoothed: his legs trail behind.
  vel.x += ((x - pos.x) / Math.max(0.008, (now - dragAt) / 1000) - vel.x) * 0.3;
  vel.y += ((dragFrom.couch.y + mouse.y - dragFrom.mouse.y - pos.y) / Math.max(0.008, (now - dragAt) / 1000) - vel.y) * 0.3;
  dragAt = now;
  pos = { x, y: dragFrom.couch.y + mouse.y - dragFrom.mouse.y };
  place(pos);
  deps.onMotion({ vel: clamp(vel.x, -1500, 1500), accel: 0, facing });
}

/** Put down: he lives there now, and that spot is returned. Thrown: he falls down and crawls back home. */
export function dragEnd(): Home | null {
  if (!dragFrom) return null;
  dragFrom = null;
  const thrown = Date.now() - dragAt < 80 && Math.hypot(vel.x, vel.y) > THROWN;
  vel = { x: 0, y: 0 };
  deps.onMotion({ vel: 0, accel: 0, facing });
  const center = { x: Math.round(pos.x + W / 2), y: Math.round(pos.y + H / 2) };
  const d = screen.getDisplayNearestPoint(center);
  const corner = nearestCorner(d.workArea, center);
  const spot = cornerPoint(d.workArea, corner, W, H);
  if (!thrown && Math.hypot(pos.x - spot.x, pos.y - spot.y) < NEAR) {
    pos = spot;
    place(pos);
    setPhase('idle');
    return { corner, displayId: d.id };
  }
const a = d.workArea;
  if (thrown) {
    void tumble(errandId, a.y + a.height - H - MARGIN);
    return null;
  }
  pos = clampToWork(pos);
  place(pos);
  setPhase('idle');
  return { corner, displayId: d.id, at: { x: clamp((pos.x - a.x) / Math.max(1, a.width - W), 0, 1), y: clamp((pos.y - a.y) / Math.max(1, a.height - H), 0, 1) } };
  return null;
}

/** Falls to the bottom of the screen, sits there for a moment, then goes home on hands and knees. */
async function tumble(id: number, floor: number) {
  setPhase('falling');
  const from = { ...pos };
  const t0 = Date.now();
  // A home corner at the top has no floor to crawl along: he goes straight back.
  while (!deps.reducedMotion() && deps.home().corner.startsWith('b') && pos.y < floor) {
    await delay(16);
    if (id !== errandId) return; // caught in mid-air, or called to work
    pos = { x: from.x, y: Math.min(floor, from.y + (GRAVITY / 2) * ((Date.now() - t0) / 1000) ** 2) };
    place(pos);
  }
  setPhase('crawling');
  await delay(700);
  if (id === errandId) await goHome(id, true);
}

/** Put the couch at home without animation (startup, settings change). */
export function parkHome() {
  pos = resolveTarget({ kind: 'home' });
  place(pos);
}
