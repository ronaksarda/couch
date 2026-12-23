import type { CouchApi, CouchEvent, GuyState } from '../electron/preload';
import { hush } from './hush';
import { draw, onHim, step } from './stick';

const api = (window as unknown as { couch: CouchApi }).couch;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- the stickman (src/stick.ts) on a canvas the size of the window ----------

const canvas = $<HTMLCanvasElement>('sprite');
const ctx = canvas.getContext('2d')!;

let state: GuyState = 'idle';
let motion = { vel: 0, facing: -1 as 1 | -1 };
let point: { x: number; y: number } | null = null;
let reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let talkOpen = false; // the chat is open and shows his lines, so the small balloon is only for when he is away from it
let mouth = 0; // 0..1, from audio amplitude

// Asleep 3 fps, idle 8 fps, 60 fps while anything moves. Slow states use a plain timer, not
// requestAnimationFrame: rAF wakes the process 60 times a second even when it then skips the frame.
const FAST: GuyState[] = ['departing', 'driving', 'arriving', 'working', 'returning', 'parking', 'talking', 'listening', 'thinking', 'held', 'falling', 'crawling'];
let last = performance.now();
let wake = 0;
let audioLevel: (() => number) | null = null; // declared before first loop() call (TDZ)
function loop() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (audioLevel) mouth = audioLevel();
  const t = now / 1000;
  const look = { state, ...motion, mouth, point, still: reducedMotion };
  const moving = step(look, t, dt);
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) (canvas.width = w), (canvas.height = h);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  draw(ctx, look, t);
  clearTimeout(wake);
  if (!reducedMotion && (moving || mouth > 0.05 || FAST.includes(state))) requestAnimationFrame(loop);
  else wake = window.setTimeout(loop, state === 'asleep' ? 333 : 125);
}
loop();

// ---------- bubble + playback ----------

const bubble = $<HTMLDivElement>('bubble');
let bubbleTimer = 0;
const AWAY: GuyState[] = ['departing', 'driving', 'arriving', 'working', 'returning', 'held', 'falling', 'crawling'];
const showBubble = () => (bubble.hidden = talkOpen && !AWAY.includes(state));
let player: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;

function spoken(id: number) {
  api.send({ c: 'spoken', id });
}

let typeTimer = 0;
let voiceOn = true;

/** Types the line out at a lazy pace, pausing on punctuation, mouth moving. Returns the typing time in ms. */
function typeOut(text: string): number {
  clearTimeout(typeTimer);
  if (reducedMotion) {
    bubble.textContent = text;
    return 0;
  }
  let i = 0;
  let total = 0;
  for (const ch of text) total += /[.,!?]/.test(ch) ? 80 : 18;
  const step = () => {
    i++;
    bubble.textContent = text.slice(0, i);
    bubble.scrollTop = bubble.scrollHeight;
    if (!audioLevel) mouth = i < text.length ? 0.3 : 0;
    if (i < text.length) typeTimer = window.setTimeout(step, /[.,!?]/.test(text[i - 1]) ? 80 : 18);
  };
  step();
  return total;
}

// ---------- speech queue: every line finishes before the next one starts, nothing gets cut in half ----------

type Line = { id: number; text: string; bytes?: Uint8Array | null };
const queue: Line[] = [];
let active: Line | null = null;
let waitAudio = 0;

function enqueue(id: number, text: string) {
  queue.push({ id, text });
  while (queue.length > 5) queue.shift();
  pump();
}

function gotAudio(id: number, bytes: Uint8Array | null) {
  const it = active?.id === id ? active : queue.find((q) => q.id === id);
  if (!it) return;
  it.bytes = bytes;
  if (it === active && !player) {
    clearTimeout(waitAudio);
    speakLine(it);
  }
}

function pump() {
  if (active || !queue.length) return;
  const it = (active = queue.shift()!);
  $('said').textContent = it.text; // screen readers get the whole line once, not every letter
  clearTimeout(bubbleTimer);
  showBubble();
  const typing = typeOut(it.text);
  if (it.bytes !== undefined) return speakLine(it);
  // Voice on: wait for the audio stream or finish after reading time
  const read = typing + Math.max(2000, it.text.length * 55);
  waitAudio = window.setTimeout(() => finish(it), voiceOn ? Math.max(read, 8000) : read);
}

function finish(it: Line) {
  if (active !== it) return;
  clearTimeout(waitAudio);
  active = null;
  spoken(it.id);
  if (queue.length) return pump();
  bubbleTimer = window.setTimeout(() => (bubble.hidden = true), 3000); // time to finish reading
}

function stopAudio() {
  queue.length = 0;
  speechSynthesis.cancel();
  if (player) {
    player.pause();
    URL.revokeObjectURL(player.src);
  }
  player = null;
  audioLevel = null;
  mouth = 0;
  if (active) finish(active);
}

const speakLine = (it: Line) => (it.bytes ? play(it) : readAloud(it));

/** No voice from the service (no key, no credit, offline): Windows has one built in. */
function readAloud(it: Line) {
  const u = new SpeechSynthesisUtterance(it.text);
  u.rate = 1.1;
  audioLevel = () => 0.25 + 0.25 * Math.sin(performance.now() / 60);
  const end = () => {
    if (active !== it) return;
    audioLevel = null;
    mouth = 0;
    finish(it);
  };
  u.onend = end;
  u.onerror = end;
  waitAudio = window.setTimeout(end, 4000 + it.text.length * 110); // Windows without any voice installed never answers
  speechSynthesis.speak(u);
}

function play(it: Line) {
  audioCtx ??= new AudioContext({ latencyHint: 0.2 }); // 170 ms of sound in reserve, not 10: a busy PC tore his voice apart
  const el = new Audio(URL.createObjectURL(new Blob([it.bytes as Uint8Array<ArrayBuffer>], { type: 'audio/mpeg' })));
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  const src = audioCtx.createMediaElementSource(el);
  src.connect(analyser);
  analyser.connect(audioCtx.destination);
  const buf = new Float32Array(analyser.fftSize);
  audioLevel = () => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.min(1, Math.sqrt(sum / buf.length) * 6);
  };
  player = el;
  const end = () => {
    if (player !== el) return;
    URL.revokeObjectURL(el.src);
    src.disconnect(); // he talks all day: free each line's audio nodes
    analyser.disconnect();
    player = null;
    audioLevel = null;
    mouth = 0;
    finish(it);
  };
  el.addEventListener('ended', end);
  el.addEventListener('error', end);
  el.addEventListener('pause', end); // paused from outside: move on instead of hanging the line queue
  void el.play().catch(end);
}

// ---------- recorder: MediaRecorder + stops by itself (src/hush.ts) ----------

let rec: { stop(): void } | null = null;
let starting = false;
let stopAsked = false; // "stop" arrived while the mic was still opening

async function startListening() {
  if (rec || starting) return;
  starting = true;
  stopAsked = false;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { autoGainControl: false } });
  } catch {
    starting = false;
    api.send({ c: 'micError' }); // blocked or no mic: main opens the text box
    return;
  }
  starting = false;
  if (stopAsked) {
    stream.getTracks().forEach((t) => t.stop());
    return api.send({ c: 'text', text: '' });
  }
  const mr = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  const actx = new AudioContext();
  const analyser = actx.createAnalyser();
  analyser.fftSize = 4096; // about the last 90 ms, so nothing between two looks is missed
  // Only the range of a voice: no hum below, no hiss above.
  const band = new BiquadFilterNode(actx, { type: 'bandpass', frequency: 900, Q: 0.5 });
  actx.createMediaStreamSource(stream).connect(band).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const started = performance.now();
  const quiet = hush(started);
  const poll = window.setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    if (quiet(Math.sqrt(sum / buf.length), performance.now())) stop();
  }, 100);
  const stop = () => {
    if (mr.state !== 'inactive') mr.stop();
  };
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  mr.onstop = async () => {
    clearInterval(poll);
    stream.getTracks().forEach((t) => t.stop());
    void actx.close();
    rec = null;
    const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
    if (blob.size === 0) return api.send({ c: 'text', text: '' }); // nothing recorded: main says "Huh?"
    api.send({ c: 'audio', bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type });
  };
  mr.start(250);
  rec = { stop };
}

function stopListening() {
  if (starting) stopAsked = true;
  rec?.stop();
}

const talkBtn = $<HTMLButtonElement>('collapse');
const muteBtn = $<HTMLButtonElement>('mute');
muteBtn.addEventListener('click', () => api.send({ c: 'mute' }));
talkBtn.addEventListener('click', () => api.send({ c: 'toggleTalk' }));
$('quit').addEventListener('click', () => api.send({ c: 'quit' }));

// ---------- click-through: tell main when the pointer is over something solid ----------

let hit = false;
let dragging = false;
function report(over: boolean) {
  if (over === hit) return;
  hit = over;
  api.send({ c: 'hit', over });
}

function mouseAt(x: number, y: number) {
  if (dragging) return;
  document.body.classList.toggle('near', y > 90); // his buttons only show while the mouse is around
  const el = x < 0 ? null : document.elementFromPoint(x, y);
  report(!!el?.closest('.hit') || (el === canvas && onHim(x, y, state)));
}

// ---------- drag (sprite only) ----------

let down: { x: number; y: number; id: number } | null = null;
// Right-click the guy: the same menu as the tray, so Quit is always one click away.
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (onHim(e.clientX, e.clientY, state)) api.send({ c: 'menu' });
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !onHim(e.clientX, e.clientY, state)) return;
  down = { x: e.screenX, y: e.screenY, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!down) return;
  if (!dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
    dragging = true;
    api.send({ c: 'drag', phase: 'start', x: down.x, y: down.y });
  }
  if (dragging) api.send({ c: 'drag', phase: 'move', x: e.screenX, y: e.screenY });
});
canvas.addEventListener('pointerup', letGo);
canvas.addEventListener('pointercancel', letGo); // Windows took the mouse away: that is letting go too
function letGo(e: PointerEvent) {
  if (!down) return;
  if (canvas.hasPointerCapture(down.id)) canvas.releasePointerCapture(down.id);
  if (dragging) api.send({ c: 'drag', phase: 'end', x: e.screenX, y: e.screenY });
  else api.send({ c: 'mic' }); // a plain click on him: talk. He stops listening when you go quiet, or on the next click. Never always-on.
  down = null;
  dragging = false;
}

// ---------- events from main ----------

api.on((ev: CouchEvent) => {
  switch (ev.t) {
    case 'state':
      state = ev.state;
      document.body.classList.toggle('away', AWAY.includes(state));
      return;
    case 'motion':
      motion = { vel: ev.vel, facing: ev.facing };
      return;
    case 'point':
      point = ev.at;
      return;
    case 'status':
      if (active) return; // a real line is up: do not talk over it
      clearTimeout(bubbleTimer);
      clearTimeout(typeTimer);
      showBubble();
      bubble.textContent = ev.text;
      bubbleTimer = window.setTimeout(() => (bubble.hidden = true), 6000);
      return;
    case 'say':
      return enqueue(ev.id, ev.text);
    case 'audio':
      return gotAudio(ev.id, ev.bytes);
    case 'stopAudio':
      return stopAudio();
    case 'listen':
      if (ev.on) void startListening();
      else stopListening();
      return;
    case 'mouse':
      return mouseAt(ev.x, ev.y);
    case 'talk':
      talkOpen = ev.open;
      talkBtn.setAttribute('aria-pressed', String(ev.open));
      if (ev.open) showBubble();
      return;
    case 'settings':
      reducedMotion = ev.reducedMotion;
      voiceOn = ev.voice && !ev.muted;
      muteBtn.textContent = ev.muted ? '🔇' : '🔊';
      muteBtn.setAttribute('aria-pressed', String(ev.muted));
      return;
  }
});

api.send({ c: 'ready', osReducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
