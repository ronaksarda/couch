// The stickman: clean vector lines on a canvas, no image assets. He stands, walks, points and gestures. He never sits.
// Coordinates are window pixels. SHOULDER and the arm length must match electron/drive.ts, which parks him by them.
import type { GuyState } from '../electron/preload';

const GROUND = 203;
const HIP = { x: 120, y: 168 };
const SHOULDER_Y = 138;
const HEAD_R = 13;
const ARM = 16; // each half: 32 in total
const LEG = 17.5;

const INK = '#1d1b19';
const PAPER = '#fff';
const ACCENT = '#2563eb';

type P = { x: number; y: number };

/** Angles in radians from straight down. Positive swings toward the way he faces. */
interface Pose {
  lean: number;
  drop: number; // hips down, px
  head: number; // head tilt forward, px
  armA: number; // front arm: upper, lower
  foreA: number;
  armB: number; // back arm
  foreB: number;
  thighA: number;
  shinA: number;
  thighB: number;
  shinB: number;
}

const STAND: Pose = { lean: 0, drop: 0, head: 0, armA: 0.28, foreA: 0.42, armB: -0.28, foreB: -0.12, thighA: 0.16, shinA: 0.12, thighB: -0.16, shinB: -0.2 };

export interface Look {
  state: GuyState;
  vel: number;
  facing: 1 | -1;
  mouth: number; // 0..1 from the voice
  point: P | null; // window coordinates
  still: boolean; // reduced motion
}

const pose: Pose = { ...STAND };
let walk = 0;
let nextBlink = 2;
let fidget: { kind: 'wave' | 'look' | 'stretch'; from: number } | null = null;
let nextFidget = 14;

const WALKING: GuyState[] = ['departing', 'driving', 'returning'];

function target(l: Look, t: number): Pose {
  const s = Math.sin;
  if (WALKING.includes(l.state) && !l.still) {
    const a = s(walk);
    const lift = (x: number) => Math.max(0, Math.cos(x)) * 0.95; // knee bends while that leg swings forward
    return {
      lean: 0.13, drop: Math.abs(Math.cos(walk)) * 1.6, head: 1,
      armA: -a * 0.65, foreA: -a * 0.65 + 0.6, armB: a * 0.65, foreB: a * 0.65 + 0.6,
      thighA: a * 0.62, shinA: a * 0.62 - lift(walk), thighB: -a * 0.62, shinB: -a * 0.62 - lift(walk + Math.PI),
    };
  }
  switch (l.state) {
    case 'held': {
      // Hanging by the scruff: legs trail behind the swing and kick.
      const swing = Math.max(-0.9, Math.min(0.9, (-l.vel * l.facing) / 900));
      const kick = l.still ? 0 : s(t * 13) * 0.35;
      return { lean: swing * 0.35, drop: 0, head: -1, armA: 2.3 + s(t * 11) * 0.35, foreA: 2.7 - s(t * 11) * 0.5, armB: -2.2 + s(t * 12) * 0.35, foreB: -2.6 - s(t * 12) * 0.5, thighA: swing + 0.3 + kick, shinA: swing * 1.3 - 0.1 + kick, thighB: swing - 0.3 - kick, shinB: swing * 1.3 - 0.5 - kick };
    }
    case 'falling':
      return { lean: -0.15, drop: -4, head: -2, armA: 2.5, foreA: 2.9, armB: -2.5, foreB: -2.9, thighA: 0.75, shinA: 0.2, thighB: -0.75, shinB: -0.9 };
    case 'crawling': {
      // On hands and knees. The opposite arm and knee move together.
      const a = l.vel ? s(walk * 0.7) : 0;
      return { lean: 1.36, drop: 16.5, head: 0, armA: -0.45 + a * 0.4, foreA: 0.75 + a * 0.3, armB: -0.45 - a * 0.4, foreB: 0.75 - a * 0.3, thighA: -a * 0.38, shinA: -1.45, thighB: a * 0.38, shinB: -1.5 };
    }
    case 'listening':
      return { ...STAND, lean: 0.12, head: 2, armA: 1.1, foreA: 2.95 }; // hand to the ear
    case 'thinking':
      return { ...STAND, head: 1, armA: 1, foreA: 3.55 + s(t * 5) * 0.08, armB: 0.35, foreB: 1.3 }; // hand on the chin
    case 'talking':
      return { ...STAND, armA: 0.6 + s(t * 5) * 0.18, foreA: 1.75 + s(t * 7) * 0.3 };
    case 'delivering':
      return { ...STAND, armA: 0.95, foreA: 1.75, armB: 0.8, foreB: 1.6 };
    case 'working':
      return { ...STAND, armA: 0.85, foreA: 1.6 + s(t * 16) * 0.12, armB: 0.7, foreB: 1.5 - s(t * 16) * 0.12 }; // typing in the air
    case 'sulking':
      return { ...STAND, lean: 0.06, head: 4, armA: 0.5, foreA: 1.9, armB: 0.35, foreB: 1.75 }; // arms crossed
    case 'asleep':
      return { ...STAND, lean: 0.12, head: 6, drop: 1.5 + s(t * 1.4) * 0.6, armA: 0.12, foreA: 0.06, armB: -0.05, foreB: 0.02 };
  }
  const breath = { ...STAND, drop: 0.5 + s(t * 1.8) * 0.5 };
  if (l.still || !fidget) return breath;
  if (fidget.kind === 'wave') return { ...breath, armA: 2.5, foreA: 2.9 + s(t * 11) * 0.42 };
  if (fidget.kind === 'stretch') return { ...breath, drop: -2, head: -1, armA: 2.75, foreA: 3.0, armB: -2.75, foreB: -3.0 };
  return breath;
}

/** Moves the pose toward its target. Returns true while anything is still moving, so the caller keeps the frame rate up. */
export function step(l: Look, t: number, dt: number): boolean {
  if (l.state !== 'idle') (fidget = null), (nextFidget = t + 12);
  else if (fidget && t - fidget.from > 1.8) (fidget = null), (nextFidget = t + 14 + Math.random() * 16);
  else if (!fidget && t > nextFidget) fidget = { kind: (['wave', 'look', 'stretch'] as const)[Math.floor(Math.random() * 3)], from: t };
  if (l.state === 'crawling') walk += (Math.abs(l.vel) * dt) / 15;
  if (WALKING.includes(l.state)) walk += (Math.max(Math.abs(l.vel), 260) * dt) / 24;

  const to = target(l, t);
  if (l.point) {
    // Straight arm from the shoulder to the thing he is showing.
    const sh = joints(l.facing).shoulder;
    to.armA = to.foreA = Math.atan2((l.point.x - sh.x) * l.facing, l.point.y - sh.y);
    to.armB = STAND.armB;
    to.foreB = STAND.foreB;
    to.head = 1;
  }
  const k = l.still ? 1 : 1 - Math.exp(-dt * (WALKING.includes(l.state) ? 22 : 13));
  let moving = 0;
  for (const key of Object.keys(pose) as (keyof Pose)[]) {
    const d = to[key] - pose[key];
    pose[key] += d * k;
    moving = Math.max(moving, Math.abs(d));
  }
  return !l.still && (moving > 0.02 || fidget !== null || l.point !== null);
}

const from = (o: P, len: number, a: number, f: number): P => ({ x: o.x + Math.sin(a) * len * f, y: o.y + Math.cos(a) * len });

function joints(f: 1 | -1) {
  const hip = { x: HIP.x, y: HIP.y + pose.drop };
  const up = hip.y - pose.drop - SHOULDER_Y;
  const shoulder = { x: hip.x + Math.sin(pose.lean) * up * f, y: hip.y - Math.cos(pose.lean) * up };
  const head = { x: shoulder.x + (pose.head * 0.6 + Math.sin(pose.lean) * 14) * f, y: shoulder.y - HEAD_R - 5 + Math.max(0, pose.head) * 0.6 };
  const elbowA = from(shoulder, ARM, pose.armA, f);
  const elbowB = from(shoulder, ARM, pose.armB, f);
  const kneeA = from(hip, LEG, pose.thighA, f);
  const kneeB = from(hip, LEG, pose.thighB, f);
  return {
    hip, shoulder, head, elbowA, elbowB, kneeA, kneeB,
    handA: from(elbowA, ARM, pose.foreA, f),
    handB: from(elbowB, ARM, pose.foreB, f),
    footA: from(kneeA, LEG, pose.shinA, f),
    footB: from(kneeB, LEG, pose.shinB, f),
  };
}

export function draw(c: CanvasRenderingContext2D, l: Look, t: number) {
  const f = l.facing;
  const j = joints(f);
  c.save();
  c.lineCap = c.lineJoin = 'round';

  if (l.state !== 'held' && l.state !== 'falling') {
    c.fillStyle = 'rgba(0,0,0,0.13)';
    c.beginPath();
    c.ellipse(HIP.x + (l.state === 'crawling' ? 12 * f : 0), GROUND + 1.5, l.state === 'crawling' ? 34 : 19, 3, 0, 0, Math.PI * 2);
    c.fill();
  }

  const toe = (p: P): P => ({ x: p.x + 5 * f, y: p.y });
  const limbs: P[][] = [
    [j.shoulder, j.elbowB, j.handB],
    [j.hip, j.kneeB, j.footB, toe(j.footB)],
    [j.hip, j.kneeA, j.footA, toe(j.footA)],
    [{ x: j.head.x, y: j.head.y + HEAD_R - 2 }, j.shoulder, j.hip],
    [j.shoulder, j.elbowA, j.handA],
  ];
  const lines = (color: string, w: number) => {
    c.strokeStyle = color;
    c.lineWidth = w;
    for (const pts of limbs) {
      c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.stroke();
    }
  };
  const circle = (p: P, r: number) => (c.beginPath(), c.arc(p.x, p.y, r, 0, Math.PI * 2));

  // A pale edge around every line keeps him readable on dark wallpapers too.
  circle(j.head, HEAD_R + 4);
  c.fillStyle = PAPER;
  c.fill();
  lines(PAPER, 9);
  lines(INK, 4.5);
  circle(j.head, HEAD_R);
  c.fillStyle = PAPER;
  c.fill();
  c.strokeStyle = l.state === 'listening' ? ACCENT : INK;
  c.lineWidth = 3.8;
  c.stroke();

  face(c, l, j.head, t);
  extras(c, l, j, t);
  c.restore();
}

function face(c: CanvasRenderingContext2D, l: Look, h: P, t: number) {
  const f = l.facing;
  if (!l.still && t > nextBlink) nextBlink = t + 2.5 + Math.random() * 3;
  const shut = l.state === 'asleep' || (!l.still && nextBlink - t < 0.12);
  const glance = fidget?.kind === 'look' ? Math.sin((t - fidget.from) * 3.5) * 3 : 0;
  const ex = h.x + 3 * f + glance;
  const ey = h.y - 1.5 + (l.state === 'thinking' ? -1.5 : 0);
  c.strokeStyle = c.fillStyle = INK;
  c.lineWidth = 1.8;
  for (const dx of [-4, 4]) {
    c.beginPath();
    if (shut) c.moveTo(ex + dx - 2, ey), c.lineTo(ex + dx + 2, ey), c.stroke();
    else c.ellipse(ex + dx, ey, 1.6, 2.3, 0, 0, Math.PI * 2), c.fill();
    if (l.state === 'sulking') c.beginPath(), c.moveTo(ex + dx - 2.5, ey - 5 + Math.sign(dx) * -1), c.lineTo(ex + dx + 2.5, ey - 5 + Math.sign(dx)), c.stroke();
  }
  const m = { x: h.x + 3 * f, y: h.y + 6 };
  c.beginPath();
  if (l.state === 'held' || l.state === 'falling') c.ellipse(m.x, m.y + 1, 2.6, 3.4, 0, 0, Math.PI * 2), c.fill();
  else if (l.mouth > 0.05) c.ellipse(m.x, m.y, 2.8, 1 + l.mouth * 3, 0, 0, Math.PI * 2), c.fill();
  else if (l.state === 'sulking') c.arc(m.x, m.y + 3, 3.5, Math.PI * 1.2, Math.PI * 1.8), c.stroke();
  else if (l.state === 'thinking' || l.state === 'asleep') c.moveTo(m.x - 2, m.y), c.lineTo(m.x + 2, m.y), c.stroke();
  else c.arc(m.x, m.y - 3, 4, Math.PI * 0.2, Math.PI * 0.8), c.stroke();
}

function extras(c: CanvasRenderingContext2D, l: Look, j: ReturnType<typeof joints>, t: number) {
  const f = l.facing;
  const time = l.still ? 0 : t;
  if (l.point) {
    // A soft pulse at the fingertip: "this one".
    const p = l.still ? 0.5 : (t * 1.3) % 1;
    c.strokeStyle = ACCENT;
    c.lineWidth = 2.5;
    c.globalAlpha = 1 - p;
    c.beginPath();
    c.arc(j.handA.x, j.handA.y, 4 + p * 9, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 1;
    c.fillStyle = ACCENT;
    c.beginPath();
    c.arc(j.handA.x, j.handA.y, 3.4, 0, Math.PI * 2);
    c.fill();
  }
  if (l.state === 'listening') {
    c.strokeStyle = ACCENT;
    c.lineWidth = 2.2;
    for (let i = 0; i < 3; i++) {
      c.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(time * 4 - i * 0.7));
      c.beginPath();
      c.arc(j.head.x + 14 * f, j.head.y, 7 + i * 5, f > 0 ? -0.6 : Math.PI - 0.6, f > 0 ? 0.6 : Math.PI + 0.6);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  if (l.state === 'asleep') {
    c.font = '700 12px system-ui';
    c.lineWidth = 3;
    c.strokeStyle = PAPER;
    c.fillStyle = INK;
    for (let i = 0; i < 2; i++) {
      const p = (time * 0.45 + i * 0.5) % 1;
      const at = [j.head.x + (14 + p * 12) * f, j.head.y - 12 - p * 18] as const;
      c.globalAlpha = 1 - p;
      c.strokeText('z', ...at);
      c.fillText('z', ...at);
    }
    c.globalAlpha = 1;
  }
}

/** Is this window point on him? A box, not the thin lines: nobody can click a 4 px arm. */
export const onHim = (x: number, y: number, state: GuyState) => Math.abs(x - HIP.x) <= (state === 'crawling' ? 52 : 24) && y >= GROUND - 100 && y <= GROUND + 4;
