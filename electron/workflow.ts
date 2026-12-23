// Mastra workflow `couch-request`: listen, stall, plan, check, then up to 4 slots of
// confirm (suspend) -> run -> pick (suspend), then respond, remember.
// Slot 4 exists only for the follow-up a pick implies ("second" opens the second file).
import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import * as drive from './drive';
import { BrainError, getProvider, plan, TAG_SIZES, ollamaTag } from './gemma';
import { profileSummary, recallGraph, recordHabit, rememberEdge } from './memory';
import { learnFrom, recall } from './learn';
import { people } from './people';
import { pushWatchEvent } from './watch';
import { captureError, requestTrace, span, type TraceRef } from './trace';
import { isEcho, judgeTone, line, smallTalk, type LineKind, type Tone } from './persona';
import { addOpen, appJob, FOR_LATER, onlyLooks, RETRY_AS_AGENT, parseQuickPower, quickSteps, catalog, createConfirm, isRef, judgeStep, parsePick, routeDim, takeConfirm, toAgent, type Step } from './policy';
import { listDevices, resolveDevice } from './devices/registry';
import { kindOf, noDeviceLine } from './tools/devices';
import { tools } from './tools';
import { lastProject } from './tools/code';
import { knowsApp, siteUrl } from './tools/local';
import { rt, ToolError, type ConfirmInfo, type Ctx as ToolCtx, type Item, type Outcome } from './tools/rt';
import { isNoise } from './voice';

export interface UI {
  say(text: string): void;
  progress(text: string): void;
  thinking(): void;
  idle(): void;
  sulk(): void;
  /** show = put it on the screen. Otherwise it only lands in the chat. */
  cards(items: Item[], picking: boolean, show: boolean): void;
  card(title: string, body: string, show?: boolean): void;
  confirm(id: string, info: { action: string; source: string; dest: string; size: string; image?: string }): void;
  closeConfirm(): void;
  showTarget(t: drive.Target): void;
  /** A habit crossed 3 uses on 2+ days: offer the last T0/T1 step as a tray shortcut. Never run it automatically. */
  offerShortcut(step: Step): void;
}

const SLOTS = 4;
const PICK_MS = 60_000;
const CONFIRM_MS = 60_000;

const State = z.object({
  requestId: z.string(),
  text: z.string(),
  stalled: z.boolean(),
  steps: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) })),
  modes: z.array(z.string()),
  reply: z.string(),
  lines: z.array(z.string()),
  kind: z.string().nullable(), // line bank for the final line when no explicit line
  stop: z.boolean(),
  failed: z.boolean(),
  items: z.array(z.any()),
  prev: z.any(),
  chosen: z.boolean(),
  preset: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) })).nullable(),
  ran: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) })),
});
type S = z.infer<typeof State>;

let ui: UI;
let lastResults: Item[] = [];
export const lastItems = () => lastResults;
const turns: { user: string; reply: string }[] = [];
const stallTimers = new Map<string, NodeJS.Timeout>();

type Current = { requestId: string; abort: AbortController; trace: TraceRef | null; run: { resume: Function; cancel: () => Promise<void> } };
let current: Current | null = null;
type Pending = { kind: 'pick'; step: string; items: Item[]; timer: NodeJS.Timeout } | { kind: 'confirm'; step: string; timer: NodeJS.Timeout };
let pending: Pending | null = null;
let lastAsked = { text: '', at: 0 }; // the request a correction belongs to, for ten minutes
const tone: Tone = { since: -Infinity };
let seq = 0; // newest request wins, even while an older one is still being cancelled
const signals = new Map<string, AbortSignal>(); // requestId -> that run's own cancel signal
const sig = (requestId: string) => signals.get(requestId) ?? AbortSignal.abort();
let sheetId = ''; // the confirm sheet on screen right now; taps on any older sheet are ignored

const toolCtx = (s: S, signal: AbortSignal): ToolCtx => ({ requestId: s.requestId, userText: s.text, signal, prev: (s.prev as Item) ?? null, last: lastResults });

function targetFor(step: Step, ctx: ToolCtx): drive.Target | null {
  const t = tools[step.tool];
  if (t.target) return t.target(step.args, ctx);
  // He only moves for something you can see him go to: the video player, or a device tile on the open panel.
  // Searches, files, timers and answers happen from the couch.
  return catalog[step.tool].anchor === 'playerWindow' && drive.targetVisible({ kind: 'playerWindow' }) ? { kind: 'playerWindow' } : null;
}

const brainLine = (e: BrainError): string =>
  ({
    'not-installed': "My brain's offline. Install Ollama from ollama.com, then ask again.",
    'not-running': "My brain's offline. Start Ollama and try again.",
    'model-missing': `My brain isn't downloaded. Tray, Brain, Download (${TAG_SIZES[ollamaTag()] ?? 'a few GB'}).`,
    oom: `Not enough memory for this brain.${e.hint ? ` Try GEMMA_MODEL=${e.hint}.` : ''}`,
    timeout: 'Thought for a whole minute. Gave up.',
    cancelled: '',
    'no-key': 'Cloud brain needs a Gemini key. Or switch back to local.',
    'rate-limit': 'Cloud brain says slow down. Give it a minute.',
    http: "My brain's acting up. Try again.",
  })[e.problem];

/** Run one catalog step, driving to its anchor through errand(). Returns the tool outcome. */
async function exec(step: Step, ctx: ToolCtx): Promise<Outcome> {
  const tool = tools[step.tool];
  const target = targetFor(step, ctx);
  const run = () => span(step.tool, 'tool', () => tool.run(step.args, ctx));
  if (step.tool === 'agent.do') {
    handsFull = true;
    return run().finally(() => (handsFull = false));
  }
  if (!target) return run();
  ui.showTarget(target);
  let out: Outcome = {};
  await span('drive', 'drive', () =>
    drive.errand(
      target,
      async () => {
        out = await run();
      },
      catalog[step.tool].tier === 0, // read-only: start it while he drives
    ),
  );
  return out;
}

/** Only a change to something of theirs is worth a question. Opening, playing or reading the best match is not. */
function mustPick(s: S, i: number, items: Item[]): boolean {
  if (items.length < 2) return false;
  const next = s.steps[i + 1] as Step | undefined;
  if (next) return Object.values(next.args).includes('$prev') && catalog[next.tool].tier >= 2;
  return !!items[0].then; // "turn off the lamp" with two lamps
}

function absorb(s: S, out: Outcome, i: number): S {
  const lines = [...s.lines, ...(out.say ? [out.say] : [])];
  if (out.card) ui.card(out.card.title, out.card.body, out.card.show);
  const items = out.items ?? [];
  if (out.items) {
    lastResults = items;
  }
  const ask = !out.chosen && mustPick(s, i, items);
  if (out.items) ui.cards(items, ask, ask || (!out.say && !s.steps[i + 1] && items.length > 1)); // a list they asked for, or a choice only they can make
  const best = items.length && (items.length === 1 || (!ask && s.steps[i + 1])) ? items[0] : null;
  const prev = out.chosen ?? best ?? (out.items ? null : s.prev);
  const found: LineKind | undefined = out.items && !out.say && items.length && (out.chosen || best) ? 'done' : out.items && !out.say && items.length ? 'found' : undefined;
  return { ...s, lines, items, prev, chosen: Boolean(out.chosen ?? best), kind: out.sayKind ?? found ?? s.kind, failed: s.failed || Boolean(out.failed), stop: s.stop || Boolean(out.failed) };
}

function stopWith(s: S, text: string, kind: LineKind | null = null): S {
  return { ...s, stop: true, lines: text ? [...s.lines, text] : s.lines, kind };
}

/** Default follow-up when a pick ends the plan: open a file/link, play media, launch an app, or the device step that waited. */
function followUp(it: Item): Step | null {
  if (it.then) return it.then;
  const map: Partial<Record<Item['kind'], Step['tool']>> = { file: 'file.open', link: 'web.open', video: 'media.play', song: 'media.play' };
  const tool = map[it.kind];
  return tool ? { tool, args: { ref: '$prev' } } : null;
}

/** Replies never speak file names unless "speak file names" is on: the names stay on the cards. */
export function hideFileNames(text: string, items: Item[]): string {
  let out = text;
  for (const it of items) {
    if (it.kind !== 'file') continue;
    const stem = it.title.replace(/\.[^.]+$/, '');
    for (const n of /[^a-z]/i.test(stem) ? [it.title, stem] : [it.title]) if (n.length >= 3) out = out.replace(new RegExp(`(?<![\\w.])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'gi'), 'that file');
  }
  return out;
}

// ---------- steps ----------

const listen = createStep({
  id: 'listen',
  inputSchema: z.object({ requestId: z.string(), text: z.string(), stalled: z.boolean(), preset: State.shape.preset }),
  outputSchema: State,
  execute: async ({ inputData: i }) => {
    const s: S = { ...i, steps: [], modes: [], reply: '', lines: [], kind: null, stop: false, failed: false, items: [], prev: null, chosen: false, ran: [] };
    if (i.preset) return s; // tray action: no speech involved
    return isNoise(i.text) ? stopWith(s, '', 'huh') : s;
  },
});

const stall = createStep({
  id: 'stall',
  inputSchema: State,
  outputSchema: State,
  execute: async ({ inputData: s }) => {
    // "Hang on" only when the brain is actually slow: a quick answer gets one line, not two cutting each other off.
    // No "on it" line: he answers when he has the answer. Only a really slow brain gets one short note.
    if (!s.stop && !s.stalled && !s.preset) stallTimers.set(s.requestId, setTimeout(() => ui.say(line('stall')), 6000));
    if (!s.stop) ui.thinking();
    return s;
  },
});

const planStep = createStep({
  id: 'plan',
  inputSchema: State,
  outputSchema: State,
  execute: async ({ inputData: s }) => {
    if (s.stop) return s;
    if (s.preset) return { ...s, steps: s.preset };
    // Cloud brain: file names leave only if the user turned on "send file names to the AI".
    const hideNames = getProvider() === 'gemini' && !rt.settings().sendFileNames;
    try {
      const out = await plan({
        text: s.text,
        turns,
        profile: profileSummary(),
        memoryGraph: recallGraph(s.text, 5),
        lessons: recall(s.text).lessons,
        lastResults: lastResults.map((r) => ({ id: r.id, label: hideNames && r.kind === 'file' ? 'file (name not shared)' : `${r.kind}: ${r.title} (${r.detail})` })),
        devices: listDevices().map((d) => d.name),
        people: people().map((p) => p.name),
        project: await lastProject(),
        signal: sig(s.requestId),
        onSlow: () => ui.progress('Still thinking.'),
      });
      clearTimeout(stallTimers.get(s.requestId));
      stallTimers.delete(s.requestId);
      console.log(`[couch] plan ${out.ok ? 'ok' : 'invalid'} in ${out.ms} ms`); // timing only, never the text
      // Two unusable plans for a real sentence: work it out step by step instead of giving up.
      if (!out.ok) return s.text.split(/\s+/).length < 4 || FOR_LATER.test(s.text) ? stopWith(s, "I didn't catch that.") : { ...s, steps: [{ tool: 'agent.do', args: { goal: s.text } }] };
      if (out.plan.clarify) return stopWith(s, out.plan.clarify, 'clarify');
      const lights = listDevices().filter((d) => d.kind === 'light').map((d) => d.name);
      // A real answer goes on the card in full; he says the first sentence.
      const { reply } = out.plan;
      if (!out.plan.steps.length && reply.length > 200) {
        ui.card('Answer', reply);
        return { ...s, reply: `${reply.split(/(?<=[.!?])\s|\n/).filter(Boolean).slice(0, 2).join(' ').slice(0, 240)} The rest is in the chat.` };
      }
      return { ...s, steps: toAgent(addOpen(routeDim(out.plan.steps, s.text, lights), s.text), s.text), reply: out.plan.reply };
    } catch (e) {
      if (e instanceof BrainError) return e.problem === 'cancelled' ? { ...s, stop: true } : { ...stopWith(s, brainLine(e)), failed: true };
      throw e;
    }
  },
});

const check = createStep({
  id: 'check',
  inputSchema: State,
  outputSchema: State,
  execute: async ({ inputData: s }) => {
    if (s.stop) return s;
    const modes: string[] = [];
    for (const step of s.steps as Step[]) {
      const v = judgeStep(step, { userText: s.text, deviceKind: kindOf(step), full: rt.full(), watch: rt.watch() });
      if (v.mode === 'refuse') return stopWith(s, v.reason === 'watch-schedule' ? 'Schedule that one from the PC, not the watch.' : v.reason.startsWith('schedule') ? "I can't schedule that. It needs a yes every time." : line('refuse'));
      modes.push(v.mode);
    }
    return { ...s, modes };
  },
});

function slot(i: number) {
  const confirm = createStep({
    id: `confirm-${i}`,
    inputSchema: State,
    outputSchema: State,
    resumeSchema: z.object({ yes: z.boolean() }),
    suspendSchema: z.object({ id: z.string() }),
    execute: async ({ inputData: s, resumeData, suspend, suspendData }) => {
      if (s.stop || i >= s.steps.length || s.modes[i] !== 'confirm') return s;
      const step = s.steps[i] as Step;
      const ctx = toolCtx(s, sig(s.requestId));
      let info: ConfirmInfo;
      try {
        info = tools[step.tool].prepare
          ? await tools[step.tool].prepare!(step.args, ctx)
          : step.tool === 'web.find'
            ? { action: 'Search a site I do not know', source: String(step.args.site), dest: 'SerpApi + cloud browser', size: '-', fingerprint: async () => String(step.args.site) }
            : { action: step.tool, source: '-', dest: '-', size: '-', fingerprint: async () => JSON.stringify(step.args) };
      } catch (e) {
        if (e instanceof ToolError) return stopWith(s, e.line, e.kind);
        throw e;
      }
      if (resumeData && suspendData) {
        const why = resumeData.yes ? takeConfirm(suspendData.id, s.requestId, await info.fingerprint()) : 'no';
        if (why === null) return s;
        if (why !== 'changed') return stopWith(s, why === 'expired' ? 'Too slow. Took that as a no.' : '', 'cancel');
        ui.say('Something changed since. Look again.'); // edge 45: ask again with fresh details
      }
      const id = randomUUID();
      createConfirm(id, s.requestId, await info.fingerprint());
      sheetId = id;
      ui.say(line('confirm-ask'));
      ui.confirm(id, { action: info.action, source: info.source, dest: info.dest, size: info.size, image: info.image });
      return suspend({ id });
    },
  });

  const run = createStep({
    id: `run-${i}`,
    inputSchema: State,
    outputSchema: State,
    execute: async ({ inputData: s }) => {
      if (s.stop || i >= s.steps.length) return s;
      const step = s.steps[i] as Step;
      // Full control: a lookup that finds nothing is not the end. He goes and looks himself.
      const another = rt.full() && !s.preset && RETRY_AS_AGENT.has(step.tool) && i + 1 < SLOTS;
      const retry = (): S => {
        ui.progress('Nothing there. Trying another way.');
        return { ...s, steps: [...s.steps.slice(0, i + 1), { tool: 'agent.do', args: { goal: s.text } }], modes: [...s.modes.slice(0, i + 1), 'auto'] };
      };
      try {
        const out = absorb({ ...s, chosen: false }, await exec(step, toolCtx(s, sig(s.requestId))), i);
        if (out.failed && another) return retry();
        return out.failed ? out : { ...out, ran: [...s.ran, step] };
      } catch (e) {
        if (e instanceof drive.Cancelled) return { ...s, stop: true };
        if (e instanceof ToolError && another && e.kind === 'error') return retry();
        if (e instanceof ToolError) return { ...stopWith(s, e.line, e.kind), failed: e.kind === 'error' || e.kind === 'device-fail' || e.kind === 'device-offline' };
        if (e instanceof BrainError) return e.problem === 'cancelled' ? { ...s, stop: true } : { ...stopWith(s, brainLine(e)), failed: true };
        console.error('[couch] tool failed:', step.tool, e instanceof Error ? e.name : 'unknown');
        captureError(e); // scrubbed to the error type in trace.ts
        return { ...stopWith(s, line('error')), failed: true };
      }
    },
  });

  const pick = createStep({
    id: `pick-${i}`,
    inputSchema: State,
    outputSchema: State,
    resumeSchema: z.object({ index: z.number().int() }),
    suspendSchema: z.object({ count: z.number() }),
    execute: async ({ inputData: s, resumeData, suspend }) => {
      if (s.stop || i >= s.steps.length || s.chosen || s.items.length < 2) return s;
      const next = s.steps[i + 1] as Step | undefined;
      if (!mustPick(s, i, s.items as Item[])) return s;
      if (!resumeData) {
        ui.say(line('pick-ask'));
        return suspend({ count: s.items.length });
      }
      if (resumeData.index < 0) return stopWith(s, resumeData.index === -2 ? 'Nobody picked. Moving on.' : '', 'cancel');
      const it = s.items[resumeData.index] as Item;
      let steps = s.steps;
      let modes = s.modes;
      const follow = next ? null : followUp(it);
      if (follow) {
        const v = judgeStep(follow, { userText: s.text, deviceKind: kindOf(follow), full: rt.full(), watch: rt.watch() });
        if (v.mode === 'refuse') return stopWith(s, line('refuse'));
        steps = [...steps, follow];
        modes = [...modes, v.mode];
      }
      return { ...s, prev: it, chosen: true, steps, modes };
    },
  });
  return [confirm, run, pick] as const;
}

/** One result chosen: say what it is and what happened to it, in a few words. */
function foundLine(s: S): string | null {
  const it = s.prev;
  if (!it || !s.chosen) return null;
  const t = it.title.length > 40 ? `${it.title.slice(0, 38)}…` : it.title;
  const did = (tool: string) => s.ran.some((r) => r.tool === tool);
  if (did('media.play')) return `Playing ${t}. Enjoy.`;
  if (did('file.open') || did('web.open')) return `Opened ${t}.`;
  if (did('file.read') || did('web.read')) return null; // the answer is the line
  return `Found ${t}. It's in the popup.`;
}

const respond = createStep({
  id: 'respond',
  inputSchema: State,
  outputSchema: State,
  execute: async ({ inputData: s }) => {
    if (s.stop && !s.lines.length && !s.kind) return s; // cancelled by a newer request: that one talks
    const last = s.lines.at(-1);
    // Order: what a tool said > the reply to plain chat > the tool's line bank > "done".
    const kindLine = s.kind ? line(s.kind as LineKind) : '';
    clearTimeout(stallTimers.get(s.requestId));
    stallTimers.delete(s.requestId);
    // The brain wrote s.reply before anything was done: after a task it is a guess or the request said back. Only for chat.
    const said = last ?? foundLine(s) ?? (s.steps.length ? '' : s.reply);
    const raw = s.failed || s.stop ? (last ?? kindLine) : said && !isEcho(said, s.text) ? said : kindLine || line(s.steps.length ? 'done' : 'huh');
    const text = rt.settings().speakFileNames ? raw : hideFileNames(raw, lastResults);
    if (text) ui.say(text);
    if (s.failed) ui.sulk();
    else ui.idle();
    return { ...s, reply: text };
  },
});

const remember = createStep({
  id: 'remember',
  inputSchema: State,
  outputSchema: State,
  execute: async ({ inputData: s }) => {
    // Local, in-memory turn history for "the second one"/"move it". Profile/habits (MongoDB) arrive in a later build.
    if (!isNoise(s.text)) turns.push({ user: s.text.slice(0, 300), reply: s.reply.slice(0, 200) });
    if (turns.length > 5) turns.shift();
    // Habits: tool names only go to memory. A shortcut is only offered for a step that runs without a confirm or a ref.
    for (const st of s.ran as Step[]) {
      if (st.tool === 'app.launch' && typeof st.args.name === 'string') rememberEdge('user', 'uses', st.args.name, 'app');
      else if (st.tool === 'window.focus' && typeof st.args.title === 'string') {
        rememberEdge('user', 'switches_to', st.args.title, 'app');
        const t = st.args.title.toLowerCase();
        pushWatchEvent({ type: 'context', mode: /code|terminal|powershell|cmd|cursor/.test(t) ? 'code' : /chrome|edge|firefox|brave|browser/.test(t) ? 'browser' : 'default' });
      } else if (st.tool === 'dev.run' && typeof st.args.check === 'string') {
        rememberEdge('user', 'checks', st.args.check, 'project');
        pushWatchEvent({ type: 'context', mode: 'code' });
      }
      const plain = !Object.values(st.args).some(isRef);
      // Not waited for: the next request must not queue behind a database.
      void recordHabit(st.tool).then((offer) => offer && plain && judgeStep(st, { userText: '', deviceKind: kindOf(st) }).mode === 'auto' && ui.offerShortcut(st)).catch(() => undefined);
    }
    return s;
  },
});

let wf: ReturnType<typeof build>;
let mastra: Mastra;

/** One span per step. Skipped slots (nothing to do) still show up, with near-zero duration. */
function traced<T extends { id: string; execute: (p: any) => any }>(st: T): T {
  const inner = st.execute;
  st.execute = (p: unknown) => span(st.id, 'step', async () => inner(p));
  return st;
}

function build() {
  let w = createWorkflow({ id: 'couch-request', inputSchema: listen.inputSchema, outputSchema: State })
    .then(traced(listen))
    .then(traced(stall))
    .then(traced(planStep))
    .then(traced(check));
  for (let i = 0; i < SLOTS; i++) for (const st of slot(i)) w = w.then(traced(st));
  return w.then(traced(respond)).then(traced(remember)).commit();
}

export function initWorkflow(deps: UI) {
  ui = deps;
  wf = build();
  // In-memory storage: suspended picks and confirms never survive a restart (edge 44).
  mastra = new Mastra({ workflows: { 'couch-request': wf }, storage: new InMemoryStore(), logger: false });
}

function clearPending() {
  if (!pending) return;
  clearTimeout(pending.timer);
  if (pending.kind === 'confirm') ui.closeConfirm();
  pending = null;
}

async function settle(requestId: string, result: { status: string; suspended?: string[][]; error?: Error }) {
  if (current?.requestId !== requestId) return;
  if (result.status === 'suspended') {
    const step = result.suspended?.[0]?.at(-1) ?? '';
    if (step.startsWith('pick-')) {
      const timer = setTimeout(() => void answerPick(-2), PICK_MS);
      pending = { kind: 'pick', step, items: lastResults, timer };
    } else if (step.startsWith('confirm-')) {
      const timer = setTimeout(() => void resume({ yes: false }), CONFIRM_MS);
      pending = { kind: 'confirm', step, timer };
    }
    ui.idle();
    return;
  }
  if (result.status === 'failed') {
    console.error('[couch] workflow failed:', result.error?.name ?? 'unknown');
    ui.say(line('error'));
    ui.sulk();
  }
  signals.delete(requestId);
  current = null;
  void mastra.getWorkflow('couch-request').deleteWorkflowRunById(requestId).catch(() => undefined); // no snapshots piling up in RAM
}

async function resume(data: { yes: boolean } | { index: number }) {
  const c = current;
  const p = pending;
  if (!c || !p) return;
  clearPending();
  ui.thinking();
  const r = (await requestTrace(c.trace, () => c.run.resume({ step: p.step, resumeData: data })).catch((e: Error) => ({ status: 'failed', error: e }))) as { status: string; suspended?: string[][]; error?: Error };
  await settle(c.requestId, r);
}

/** Card click or "second"/"none". -1 = none, -2 = timed out. */
export function answerPick(index: number) {
  if (pending?.kind !== 'pick') return;
  if (index >= pending.items.length) return;
  void resume({ index });
}

/** Confirm sheet tap. Ids are checked again inside the step (single use, bound to this request, 60 s). */
export function answerConfirm(id: string, yes: boolean) {
  if (asking?.id === id) return asking.done(yes), 'mid' as const; // the task it belongs to is still running
  if (pending?.kind !== 'confirm' || id !== sheetId) return;
  return resume({ yes }); // the watch waits on it to collect the follow-up lines
}

// ---------- a question in the middle of a running step (the agent loop) ----------

let asking: { id: string; done(yes: boolean): void } | null = null;

/** Same sheet and same rules as a confirm step: a tap only, 60 seconds, and silence means no. A bit the user does by hand gets longer. */
export function ask(info: { action: string; source: string; dest: string; size: string; image?: string }, signal: AbortSignal, more: { say?: string; ms?: number } = {}): Promise<boolean> {
  asking?.done(false);
  return new Promise((resolve) => {
    const id = randomUUID();
    const done = (yes: boolean) => {
      if (asking?.id !== id) return;
      asking = null;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      ui.closeConfirm();
      resolve(yes);
    };
    const stop = () => done(false);
    const timer = setTimeout(stop, more.ms ?? CONFIRM_MS);
    asking = { id, done };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    ui.say(more.say ?? line('confirm-ask'));
    ui.confirm(id, info); // after the line, so the question stays the last balloon
  });
}

/** The stop hotkey, or "stop" while he is working. */
export async function stop() {
  const old = current;
  if (!old) return false;
  waiting++; // what the user put in line is dropped too, schedules are not
  current = null;
  seq++;
  clearPending();
  old.abort.abort();
  signals.delete(old.requestId);
  await old.run.cancel().catch(() => undefined);
  ui.say(line('cancel'));
  ui.idle();
  return true;
}

/** A request is running and not waiting on the user. */
export const busy = () => current !== null && pending === null && !asking;

/** A new request. While a pick is open, "second"/"none" answers it; anything else cancels the old request and starts fresh. */
export async function request(text: string, stalled = false, preset: Step[] | null = null, again = false): Promise<void> {
  if (!preset && !again) {
    const v = judgeTone(text, tone);
    if (v.kind === 'apology' || v.kind === 'thanks') {
      ui.say(v.line);
      return ui.idle();
    }
    if (v.kind === 'warn') ui.say(v.line); // complains, then does it anyway
  }
  if (!preset && busy() && /^(stop|cancel|abort|halt|wait stop|stop (it|that|now))[.! ]*$/i.test(text.trim())) return void (await stop());
  if ((pending?.kind === 'confirm' || asking) && !preset) {
    const t = text.toLowerCase().replace(/[^a-z\s]/g, '').trim();
    // A spoken "no" counts. A spoken "yes" does not: a Yes is always a tap, so a voice in the room can't approve a change.
    if (/^(no|nope|cancel|stop|dont|never ?mind)( thanks)?$/.test(t)) return void (asking ? asking.done(false) : resume({ yes: false }));
    if (/^(yes|yeah|yep|ok|okay|sure|do it|go|confirm)( please)?$/.test(t)) {
      ui.say('Tap Yes on the sheet. Rules.');
      return ui.idle();
    }
  }
  if (pending?.kind === 'pick' && !preset) {
    const p = parsePick(text, pending.items);
    if (p !== null) return answerPick(p === 'none' ? -1 : p);
  }
  // "From now on..." and "no, I meant..." teach him something. The second kind usually is a new request too.
  const taught = preset ? null : learnFrom(text, Date.now() - lastAsked.at < 10 * 60_000 ? lastAsked.text : null);
  if (taught?.done) {
    ui.say(line('learned'));
    return ui.idle();
  }
  if (!preset && !taught) lastAsked = { text, at: Date.now() };
  if (!preset && !pending) {
    // Chit-chat and plain on/off are answered here: instant, and no brain call for "hey, what's up".
    const chat = smallTalk(text);
    if (chat) {
      ui.say(chat);
      turns.push({ user: text.slice(0, 300), reply: chat });
      if (turns.length > 5) turns.shift();
      return ui.idle();
    }
    // "summarize my screen": skip the planning call, the question is the user's own words.
    if (onlyLooks(text)) preset = [{ tool: 'screen.look', args: { question: text } }];
    // "Second", "open the third one": from the list he showed last.
    const nth = lastResults.length > 1 && /^(?:(?:open|play|show|the|me|please) )*(?:first|second|third|fourth|fifth|last|\d(?:st|nd|rd|th))(?: one)?(?: please)?[.! ]*$/i.test(text.trim()) ? parsePick(text, lastResults) : null;
    const after = typeof nth === 'number' && lastResults[nth] ? followUp(lastResults[nth]) : null;
    if (after) preset = [{ ...after, args: after.args.ref === '$prev' ? { ref: lastResults[nth as number].id } : after.args }];
    const app = preset ? undefined : /^(?:(?:hey|ok|couch|stick|please|can you)[ ,]+)*(?:open (?:up )?(?:chrome|edge|firefox|(?:my |the |a )?browser) and )?(?:open|launch|start|go to)(?: up)? (.{2,40}?)(?:\.com)?(?: please| for me)?[.! ]*$/i.exec(text)?.[1];
    if (app && (knowsApp(app) || (!/^https:/i.test(app) && siteUrl(app)))) preset = [{ tool: 'app.launch', args: { name: app } }];
    const job = preset ? null : appJob(text);
    if (job && knowsApp(job)) preset = [{ tool: 'agent.do', args: { goal: text.slice(0, 4000) } }];
    preset ??= quickSteps(text);
    const quick = preset ? null : parseQuickPower(text);
    const r = quick && resolveDevice(quick.device);
    if (quick && r && (r.kind === 'one' || r.kind === 'group')) {
      const device = r.kind === 'one' ? r.device.name : quick.device;
      if ((r.kind === 'one' ? r.device.capabilities : r.devices[0].capabilities).includes('power'))
        preset = [{ tool: 'device.set', args: { device, capability: 'power', value: quick.on } }];
    }
    // "close the light" with no light: answer now instead of a slow brain call that ends in "don't know that one".
    if (quick && r?.kind === 'unknown' && /\b(lights?|lamps?|bulbs?|leds?|led lights?|fans?|ac|tv|plugs?|heater)\b/.test(quick.device)) {
      const say = noDeviceLine(quick.device);
      ui.say(say);
      turns.push({ user: text.slice(0, 300), reply: say });
      if (turns.length > 5) turns.shift();
      return ui.idle();
    }
  }
  // He works in the background, so a second wish waits its turn. A correction ("no, I meant...") replaces the task.
  if (handsFull && !taught && !asking) {
    ui.say(line('queued'));
    return later(() => request(text, stalled, preset, true));
  }
  const mine = ++seq;
  if (current) {
    const old = current;
    current = null;
    clearPending();
    old.abort.abort();

    await old.run.cancel().catch(() => undefined);
  }
  const requestId = randomUUID();
  const abort = new AbortController();
  signals.set(requestId, abort.signal);
  const run = await mastra.getWorkflow('couch-request').createRun({ runId: requestId });
  if (mine !== seq) return void signals.delete(requestId); // an even newer request arrived while this one was starting
  const cur: Current = { requestId, abort, trace: null, run: run as unknown as Current['run'] };
  current = cur;
  const r = await requestTrace(null, (ref) => {
    cur.trace = ref;
    return run.start({ inputData: { requestId, text, stalled, preset } });
  }).catch((e: Error) => ({ status: 'failed', error: e }));
  await settle(requestId, r as { status: string; suspended?: string[][] });
}

let queue: Promise<unknown> = Promise.resolve();
let waiting = 0; // goes up when Stop clears the line
let handsFull = false; // the agent loop is on a task

/** He has one pair of hands: this one starts when everything before it is done. */
function later(job: () => Promise<unknown>, keep = false) {
  const mine = waiting;
  const run = queue.then(async () => {
    while (current) await new Promise((r) => setTimeout(r, 300));
    if (keep || mine === waiting) await job();
  });
  queue = run.catch(() => undefined);
  return run;
}

/** A schedule fired. It runs like any request, so Stop works on it, and it waits its turn: he has one pair of hands. */
export function runScheduled(step: Step, label: string) {
  if (judgeStep(step, { userText: label, deviceKind: kindOf(step), full: rt.full() }).mode !== 'auto') return ui.say('That scheduled thing needs a yes now. Skipped it.');
  return later(() => request(label, false, [step]), true);
}
