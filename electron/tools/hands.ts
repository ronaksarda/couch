// agent.do: the agent loop wired to real Windows hands. He works in his own window behind the user's: no mouse, no focus.
// Only a few old-style controls need the window in front; then he borrows it for a moment, while the user touches nothing.
import { nativeImage, screen, shell, type Rectangle, powerMonitor } from 'electron';
import { setTimeout as nap } from 'node:timers/promises';
import { HandsError, runAgent, type Hands, type Scene } from '../agent';
import * as drive from '../drive';
import { BrainError, complete, locateOnScreen, overtake } from '../gemma';
import { recall, recordRun } from '../learn';
import { people } from '../people';
import type { SceneEl } from '../policy';
import * as page from './browser';
import { listApps, openApp, siteUrl } from './local';
import { rt, ToolError, type Tool } from './rt';
import { runCommand } from './shell';
import { b64, front, lines, runPs, stack, type Win } from './ui';
import { KEY_VK, MOD_VK, parseKeys, trimEls } from './ui-math';

type RealEl = SceneEl & { rect: Rectangle }; // physical pixels
type RealScene = Scene & { els: RealEl[] };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const BROWSER = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc)$/i;

let target = 0; // the window he works in; 0 = the one the user is in, page.PAGE = his own hidden browser
let browser = 0; // his own browser window, used again for the next site
let wokenUp: number[] = []; // windows that were minimised before he used them

const call = (method: string, ...args: (string | number | boolean)[]) =>
  runPs(`[CouchWin32]::${method}(${args.map((a) => (typeof a === 'boolean' ? `$${a}` : a)).join(', ')})`, 20_000);

/** A picture of his window only, also when it is covered. */
async function shot() {
  if (target === page.PAGE) {
    const jpeg = await page.shotPage();
    const [width, height] = page.pageSize();
    return { jpeg, rect: { x: 0, y: 0, width, height }, preview: nativeImage.createFromBuffer(jpeg).resize({ width: 480 }).toDataURL() };
  }
  const raw = await call('Picture', target, 1280);
  const nl = raw.indexOf('\n');
  const [x, y, width, height] = raw.slice(0, nl).split(',').map(Number);
  const jpeg = Buffer.from(raw.slice(nl), 'base64');
  return { jpeg, rect: { x, y, width, height }, preview: nativeImage.createFromBuffer(jpeg).resize({ width: 480 }).toDataURL() };
}

async function observe(signal: AbortSignal): Promise<RealScene> {
  if (target === page.PAGE) return page.observePage((await stack()).map((r) => `${r.app}: ${r.title}`));
  let scene: RealScene = { hwnd: 0, app: '', title: '', windows: [], els: [] };
  // A page needs a moment to load and a browser builds its element list only after the first question.
  for (let i = 0; i < 4; i++) {
    signal.throwIfAborted();
    const rows = await stack();
    const top = rows.find((r) => r.hwnd === target) ?? front(rows);
    if (!top) return scene;
    target = top.hwnd;
    const raw = await call('Look', target, 400, 60, i ? 600 : 200).catch((e: Error) => (e.message === 'ps-timeout' ? null : ''));
    if (raw === null) return { ...scene, hwnd: top.hwnd, app: top.app, title: top.title }; // too much to list: he looks at a picture instead
    const els = lines(raw).map(([id, type, on, foc, pw, x, y, w, h, name = '', value = '']): RealEl => ({
      id: Number(id),
      type,
      name: name.trim(),
      value: value.trim() || undefined,
      enabled: on === '1',
      focused: foc === '1',
      password: pw === '1',
      rect: { x: Number(x), y: Number(y), width: Number(w), height: Number(h) },
    }));
    scene = { hwnd: top.hwnd, app: top.app, title: top.title, windows: rows.filter((r) => r !== top).map((r) => `${r.app}: ${r.title}`), els: trimEls(els) };
    if (els.length >= 5 && (!BROWSER.test(top.app) || els.some((e) => e.type === 'Document'))) break;
    await sleep(400);
  }
  return scene;
}

const WHY: Record<string, string> = {
  gone: 'it is not there anymore',
  changed: 'it changed into something else',
  covered: 'another window is on top of it',
  nofocus: 'Windows would not bring that window to the front',
  busy: 'it needs the screen for a moment and the user is busy. Use another way',
  password: 'that is a password box, use do user',
  address: 'not in the address bar. Use open with the https address',
};

/** Quietly when the control allows it, otherwise with the window in front for a moment. */
async function act(signal: AbortSignal, soft: () => Promise<string>, hard: () => Promise<string>, force = false) {
  signal.throwIfAborted();
  let out = force ? 'front' : await soft();
  if (out === 'front') {
    signal.throwIfAborted();
    out = await hard();
  }
  if (out !== 'ok') throw new HandsError(WHY[out] ?? 'it did not take that');
}

/** Work in this window from now on, behind whatever the user is looking at. */
async function moveTo(w: Win, user: Win | undefined): Promise<number> {
  target = w.hwnd;
  const under = user && user.hwnd !== w.hwnd ? user.hwnd : 0;
  if ((await call('Behind', w.hwnd, under)) === 'min') wokenUp.push(w.hwnd);
  return under;
}

const named = (w: Win, name: string) => `${w.title} ${w.app}`.toLowerCase().includes(name.toLowerCase());

/** The window an app just opened, or the open one it switched to. Never a window the user opened or switched to meanwhile. */
async function newcomer(before: Win[], name: string, site: boolean, signal: AbortSignal): Promise<Win | undefined> {
  const old = front(before);
  const his = (w: Win) => (site ? BROWSER.test(w.app) : named(w, name));
  for (let i = 0; i < 40; i++) {
    signal.throwIfAborted();
    await sleep(200);
    const rows = await stack();
    const fresh = rows.filter((r) => !before.some((b) => b.hwnd === r.hwnd));
    // Under another name than expected: only a program that was not running before.
    const hit = fresh.find(his) ?? (i >= 15 ? fresh.find((r) => !before.some((b) => b.app === r.app)) : undefined);
    if (hit) return hit;
    const now = front(rows);
    if (!site && now && now.hwnd !== old?.hwnd && named(now, name)) return now;
    // Already open under another title: Windows may refuse to bring it forward, which suits us.
    const same = !site && i === 10 && rows.find((r) => r.title.toLowerCase().includes(name.toLowerCase()));
    if (same) return same;
  }
  return undefined;
}

/** Pressing something can open a second window of the same app: carry on there. One the user just opened is theirs. */
async function follow(before: Win[], app: string) {
  const rows = await stack();
  const fresh = rows.find((r) => r.app === app && !before.some((b) => b.hwnd === r.hwnd));
  if (!fresh || (fresh === front(rows) && (await call('Theirs')) === 'True')) return;
  const user = front(before);
  await moveTo(fresh, user?.hwnd === target ? undefined : user);
}

const MEDIA = /\b(play|watch|listen|stream)\b/i;
const THEIRS = /\b(this|that|my|the|current|open) (page|tab|window|site|article|video|form)\b|\btabs?\b|\bon (my|the) screen\b|\bhere\b/i;

const hands = (signal: AbortSignal, goal: string): Hands => ({
  observe: () => observe(signal),
  async open(name, mine) {
    if (MEDIA.test(goal)) mine = true; // his own browser is hidden and silent
    if (/^https?:/i.test(name) && !mine) {
      if (!URL.canParse(name)) throw new HandsError('that is not a web address');
      await page.go(name);
      target = page.PAGE;
      return name;
    }
    await listApps(); // installed apps win over websites with the same name
    const before = await stack();
    const site = siteUrl(name);
    // Already open: use that window, nothing to start and nothing to wait for.
    const q = name.toLowerCase();
    const open = site ? undefined : before.find((r) => !BROWSER.test(r.app) && (r.app.toLowerCase().split('.')[0] === q || r.title.toLowerCase() === q));
    if (open) {
      await moveTo(open, front(before));
      return name;
    }
    const r = await openApp(name);
    if ('many' in r) throw new HandsError(`several apps match: ${r.many.slice(0, 6).join(', ')}. Use the exact name`);
    if ('none' in r) throw new HandsError('no app with that name is installed');
    const w = await newcomer(before, r.opened, !!site, signal);
    if (!w) throw new HandsError('its window did not open');
    if (site) browser = w.hwnd; // never closed by him: the user may have opened tabs in it
    const under = await moveTo(w, front(before));
    // Fresh windows push themselves forward a little later, some more than once. If the user clicked it, it stays in front.
    for (let i = 0; under && i < 5; i++) {
      await sleep(200);
      if ((await call('Behind', w.hwnd, under)) === 'theirs') break;
    }
    return r.opened;
  },
  async focus(want) {
    const q = want.toLowerCase().replace(/^[\w.]+: /, '');
    const rows = await stack();
    const hit = rows.find((r) => r.title.toLowerCase().includes(q) || r.app.toLowerCase().includes(want.toLowerCase()));
    if (!hit) throw new HandsError('no open window matches that');
    // What they are browsing stays theirs, unless they asked about it.
    if (BROWSER.test(hit.app) && hit.hwnd !== browser && !THEIRS.test(goal)) throw new HandsError('that is the browser window of the user. Use open with the https address, it gets a window of its own');
    await moveTo(hit, front(rows));
    return hit.title;
  },
  async click(scene, el, button, force) {
    if (!el.enabled) throw new HandsError('it is disabled');
    if (scene.hwnd === page.PAGE) return page.clickPage(el, button);
    const before = await stack();
    const press = (e: SceneEl) => {
      const on = [scene.hwnd, e.id, b64(e.name), `'${button}'`] as const;
      return act(signal, () => call('BgPress', ...on), () => call('HardPress', ...on), force);
    };
    await press(el).catch(async (e) => {
      // Search results move while he decides. The same row, if there is exactly one, has another number now.
      if (!(e instanceof HandsError) || (e.message !== WHY.changed && e.message !== WHY.gone)) throw e;
      const same = (await observe(signal)).els.filter((x) => x.name === el.name && x.type === el.type);
      if (same.length !== 1) throw e;
      await press(same[0]);
    });
    await follow(before, scene.app);
  },
  async type(scene, el, text, clear) {
    if (scene.hwnd === page.PAGE) return page.typePage(el, text, clear);
    const on = [scene.hwnd, el?.id ?? 0, b64(el?.name ?? ''), b64(text), clear] as const;
    await act(signal, () => call('BgType', ...on), () => call('HardType', ...on));
  },
  async key(scene, keys, force) {
    let k: ReturnType<typeof parseKeys>;
    try {
      k = parseKeys(keys);
    } catch {
      throw new HandsError('unknown key');
    }
    if (scene.hwnd === page.PAGE) return page.keyPage(keys);
    const before = await stack();
    const on = [scene.hwnd, `[uint16[]]@(${k.mods.map((m) => MOD_VK[m]).join(',')})`, KEY_VK[k.key]] as const;
    await act(signal, () => call('BgKeys', ...on), () => call('HardKeys', ...on), force);
    await follow(before, scene.app);
  },
  async scroll(scene, dir) {
    if (scene.hwnd === page.PAGE) return page.scrollPage(dir);
    const on = [scene.hwnd, dir === 'up' ? 600 : -600] as const;
    await act(signal, () => call('BgScroll', ...on), () => call('HardScroll', ...on));
  },
  async run(command) {
    const r = await runCommand(command, signal);
    return { ok: r.code === 0, text: `exit code ${r.code}\n${r.out || '(no output)'}` };
  },
  async see(want) {
    const pic = await shot();
    const loc = await locateOnScreen(want, pic.jpeg.toString('base64'), signal);
    if (!loc.found) return null;
    const on = [target, Math.round(pic.rect.x + (loc.x / 1000) * pic.rect.width), Math.round(pic.rect.y + (loc.y / 1000) * pic.rect.height)] as const;
    if (target === page.PAGE) return { label: loc.label, click: () => page.clickAtPage((loc.x / 1000) * pic.rect.width, (loc.y / 1000) * pic.rect.height) };
    return { label: loc.label, click: () => act(signal, () => call('BgClickAt', ...on), () => call('HardClickAt', ...on)) };
  },
  async read() {
    if (target === page.PAGE) return (await page.readPage()).replace(/\n\s*\n+/g, '\n').trim();
    return Buffer.from(await call('Read', target, 300_000), 'base64').toString('utf8').replace(/\r/g, '').replace(/\n\s*\n+/g, '\n').trim();
  },
  async still(scene) {
    if (scene.hwnd === page.PAGE) return target === page.PAGE && (await page.pageTitle()) === scene.title;
    const w = (await stack()).find((r) => r.hwnd === scene.hwnd);
    return w?.title === scene.title;
  },
  /** Showing the user something is the one time the window comes to the front, and he walks over. */
  async point(el) {
    await show();
    await drive.visit(target === page.PAGE ? page.onScreen((el as RealEl).rect) : screen.screenToDipRect(null, (el as RealEl).rect));
  },
  wait: sleep,
});

const show = async () => {
  if (target === page.PAGE) page.showPage(true);
  else if (target) await call('FocusHandle', target);
};

/** A long job outlives a busy or flaky cloud brain: wait and ask again instead of dropping everything done so far. */
async function patient(system: string, user: string, signal: AbortSignal): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      return await overtake((alt) => complete(system, user, { alt, json: 'json', signal }));
    } catch (e) {
      const again = e instanceof BrainError && ['rate-limit', 'http', 'timeout'].includes(e.problem);
      if (!again || i >= 3) throw e;
      if (e.problem === 'rate-limit') rt.status('The cloud brain needs a breather');
      await nap(e.problem === 'rate-limit' ? 20_000 : 1500, undefined, { signal });
    }
  }
}

/** The Windows helper and the app list take a few seconds the first time. Do that before the first request. */
export const warmUp = () => Promise.allSettled([stack(), listApps()]);

export const handsTools: Record<string, Tool<any>> = {
  'agent.do': {
    async run(a: { goal: string }, ctx) {
      // Recipes are keyed on what the user said, not on how the model rephrased it.
      const asked = ctx.userText.trim().split(/\s+/).length >= 3 ? ctx.userText.trim() : a.goal;
      const goal = asked === a.goal ? a.goal : `${a.goal}\nThe user's exact words: "${asked}"`;
      let stay = 0;
      target = 0;
      wokenUp = [];
      rt.working(true);
      try {
        const out = await runAgent(goal, {
          hands: hands(ctx.signal, goal),
          decide: async (system, user) => {
            const t0 = Date.now();
            const out = await patient(system, user, ctx.signal);
            console.log(`[couch] agent step decided in ${Date.now() - t0} ms`); // timing only, never the text
            return out;
          },
          confirm: async (what, where) => {
            const pic = await shot().catch(() => null); // so the user can check who it goes to
            return rt.ask({ action: what, source: where || 'Screen', dest: '-', size: '-', image: pic?.preview }, ctx.signal);
          },
          handOver: async (what, where) => {
            const user = front(await stack());
            await show(); // their hands are needed in his window
            try {
              return await rt.ask({ action: what, source: where || 'Screen', dest: '-', size: '-' }, ctx.signal, { say: 'Your turn. Tap yes when you are done.', ms: 5 * 60_000 });
            } finally {
              if (target === page.PAGE) page.showPage(false);
              else if (user && user.hwnd !== target) await call('Behind', target, user.hwnd);
            }
          },
          status: rt.status,
          signal: ctx.signal,
          full: rt.full(),
          hints: { ...recall(asked), names: people().map((p) => p.name) },
        });
        if (out.pointing) stay = 8000;
        else if (out.show && target === page.PAGE) await shell.openExternal(page.pageUrl()); // a page they want to see belongs in their own browser
        // Busy somewhere else: the window stays behind theirs, nothing jumps in front of someone who is typing.
        else if (out.show && powerMonitor.getSystemIdleTime() >= 3) await show();
        if (!out.declined) recordRun(asked, out.trail, out.ok, out.why ?? out.say);
        return { say: out.say, failed: !out.ok && !out.declined };
      } catch (e) {
        if (ctx.signal.aborted) throw new BrainError('cancelled');
        if (e instanceof HandsError) throw new ToolError(`Got stuck: ${e.message}.`);
        throw e;
      } finally {
        rt.working(false);
        if (!stay) page.restPage();
        for (const h of new Set([target, ...wokenUp])) if (h > 0) void call('Rest', h, wokenUp.includes(h)).catch(() => undefined);
        drive.leave(stay);
      }
    },
  },
};
