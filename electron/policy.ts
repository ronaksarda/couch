// Policy engine: the model proposes, this file decides. No Electron imports (also used by the index worker and tests).
import { realpath } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { basename, join, sep } from 'node:path';
import { z } from 'zod';

// ---------- tool catalog: names, tiers, strict arg schemas ----------

/** T0 read-only (auto), T1 reversible (auto), T2 changes data (confirm), T3 forbidden (never implemented). */
export type Tier = 0 | 1 | 2 | 3;
export type Anchor = 'home' | 'resultsWindow' | 'device' | 'playerWindow' | 'screenPoint';

// A reference into the last result set ("r1".."r5") or the previous step's result ("$prev").
// The model never writes paths, hosts or URLs for file/device tools: their schemas have no field for one.
export const isRef = (v: unknown) => typeof v === 'string' && /^(\$prev|r[1-9])$/.test(v);
const Ref = z.string().refine(isRef, 'ref must be "$prev" or r1..r9');
const Short = (n: number) => z.string().trim().min(1).max(n);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/);

export const CAPABILITIES = [
  'power',
  'brightness',
  'colorTemp',
  'color',
  'volume',
  'mute',
  'input',
  'channel',
  'targetTemp',
  'mode',
  'fanSpeed',
  'position',
  'lock',
] as const;
export type Capability = (typeof CAPABILITIES)[number];
const DeviceValue = z.union([z.boolean(), z.number(), Short(20)]);

const tool = <S extends z.ZodType>(tier: Tier, anchor: Anchor, desc: string, args: S) => ({ tier, anchor, desc, args });

const Where = z.enum(['desktop', 'documents', 'downloads']);

export const catalog = {
  'file.search': tool(
    0,
    'resultsWindow',
    'Search local files by words, name hints, type, date, folder.',
    z
      .object({
        keywords: z.array(Short(60)).max(10).default([]),
        nameHints: z.array(Short(60)).max(5).default([]),
        extensions: z.array(z.string().regex(/^[a-z0-9]{1,8}$/i)).max(8).default([]),
        modifiedAfter: IsoDate.nullable().default(null),
        modifiedBefore: IsoDate.nullable().default(null),
        folderHint: Short(60).nullable().default(null),
      })
      .strict(),
  ),
  'file.read': tool(0, 'home', 'Answer a question about one file from the results.', z.object({ ref: Ref, question: Short(300) }).strict()),
  'file.open': tool(1, 'resultsWindow', 'Open a file from the results. browser=true opens it in the web browser.', z.object({ ref: Ref, browser: z.boolean().optional() }).strict()),
  'file.reveal': tool(1, 'resultsWindow', 'Show a file from the results in Explorer.', z.object({ ref: Ref }).strict()),
  'file.copy': tool(2, 'resultsWindow', 'Copy a result file into an allowed folder by name (e.g. Desktop).', z.object({ ref: Ref, dest: Short(60) }).strict()),
  'file.move': tool(
    2,
    'resultsWindow',
    'Move or rename a result file inside allowed folders.',
    z.object({ ref: Ref, dest: Short(60), newName: z.string().regex(/^[^\\/:*?"<>|]{1,120}$/).optional() }).strict(),
  ),
  'file.undo': tool(1, 'resultsWindow', 'Undo the last file copy or move (10 minutes).', z.object({}).strict()),
  'note.add': tool(1, 'screenPoint', 'Append a line to the notes file.', z.object({ text: Short(500) }).strict()),
  'web.find': tool(
    0,
    'resultsWindow',
    'Find a page or item on a named website.',
    z.object({ site: Short(100), query: Short(150), filetype: z.string().regex(/^[a-z0-9]{1,5}$/).optional() }).strict(),
  ),
  'web.search': tool(0, 'home', 'Search the whole web and answer: news, weather, prices, scores, facts that change.', z.object({ query: Short(200) }).strict()),
  'web.read': tool(
    0,
    'home',
    'Read one web page (result ref or https url) and answer.',
    z.object({ ref: Ref.optional(), url: Short(500).optional(), question: Short(300) }).strict(),
  ),
  'web.download': tool(2, 'resultsWindow', 'Download a file from a result or url into Downloads/Couch.', z.object({ ref: Ref.optional(), url: Short(500).optional() }).strict()),
  'web.open': tool(1, 'resultsWindow', 'Open a result link or https url in the browser.', z.object({ ref: Ref.optional(), url: Short(500).optional() }).strict()),
  'media.search': tool(0, 'resultsWindow', 'Search YouTube for a song or video.', z.object({ query: Short(150), kind: z.enum(['song', 'video']) }).strict()),
  'media.play': tool(1, 'playerWindow', 'Play a media result.', z.object({ ref: Ref }).strict()),
  'media.control': tool(
    1,
    'playerWindow',
    'Pause, resume, stop or set volume of the in-app player.',
    z.object({ action: z.enum(['pause', 'resume', 'stop', 'volume']), level: z.number().optional() }).strict(),
  ),
  'screen.look': tool(
    2,
    'home',
    'ONLY when the user asks you to look at or read their screen. One screenshot, answers the question, cannot act.',
    z.object({ question: Short(300) }).strict(),
  ),
  'screen.dim': tool(1, 'screenPoint', 'Dim the SCREEN (display) 0 to 85 percent. 0 restores.', z.object({ level: z.number() }).strict()),
  'screen.brightness': tool(1, 'screenPoint', 'Set the real SCREEN brightness 5 to 100, or "up"/"down".', z.object({ level: z.union([z.number(), z.enum(['up', 'down'])]) }).strict()),
  'app.launch': tool(1, 'screenPoint', 'Launch an installed app by name.', z.object({ name: Short(80) }).strict()),
  'system.volume': tool(1, 'screenPoint', 'Windows SYSTEM volume up, down, or toggle mute (the whole PC, not the in-app player).', z.object({ action: z.enum(['up', 'down', 'mute']) }).strict()),
  'system.lock': tool(1, 'screenPoint', 'Lock the PC (Windows lock screen).', z.object({}).strict()),
  'system.sleep': tool(2, 'screenPoint', 'Put the PC to sleep.', z.object({}).strict()),
  'timer.set': tool(1, 'screenPoint', 'Reminder after N minutes with a label.', z.object({ minutes: z.number().positive().max(10080), label: Short(120) }).strict()),
  'clipboard.copy': tool(1, 'screenPoint', 'Copy given text, or a result file path, to the clipboard.', z.object({ text: Short(2000).optional(), ref: Ref.optional() }).strict()),
  'schedule.add': tool(
    1,
    'screenPoint',
    'Run one T0/T1 step later. at = ISO local datetime, or inMinutes.',
    z
      .object({
        at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/).optional(),
        inMinutes: z.number().positive().max(10080).optional(),
        repeat: z.enum(['none', 'daily', 'weekdays']).default('none'),
        label: Short(120),
        step: z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) }).strict().nullable().default(null),
      })
      .strict(),
  ),
  'schedule.list': tool(0, 'home', 'List timers and schedules.', z.object({}).strict()),
  'schedule.cancel': tool(1, 'home', 'Cancel a timer or schedule by label words, or the latest.', z.object({ label: Short(120).optional() }).strict()),
  'device.list': tool(0, 'home', 'List smart devices, optionally by room.', z.object({ room: Short(40).optional() }).strict()),
  'device.status': tool(0, 'device', 'Read one device state. device = spoken name.', z.object({ device: Short(60) }).strict()),
  'device.set': tool(
    1,
    'device',
    'Set a device capability. device = spoken name.',
    z.object({ device: Short(60), capability: z.enum(CAPABILITIES), value: DeviceValue }).strict(),
  ),
  'device.scene': tool(1, 'device', 'Run a saved scene by name.', z.object({ name: Short(40) }).strict()),
  'device.discover': tool(0, 'home', 'Look for new devices on the local network.', z.object({}).strict()),
  'device.add': tool(2, 'home', 'Add a discovered device from the results.', z.object({ ref: Ref, name: Short(40), room: Short(40).optional() }).strict()),
  'device.remove': tool(2, 'home', 'Remove a device from the registry.', z.object({ device: Short(60) }).strict()),
  'window.list': tool(0, 'resultsWindow', 'List open desktop windows (app & title).', z.object({}).strict()),
  'window.focus': tool(1, 'screenPoint', 'Bring an open window or app to the front by title or ref.', z.object({ title: Short(80).optional(), ref: Ref.optional() }).strict()),
  'ui.scroll': tool(1, 'screenPoint', 'Scroll up or down on the active window.', z.object({ direction: z.enum(['up', 'down']), amount: z.number().int().min(1).max(10).default(3) }).strict()),
  'ui.key': tool(1, 'screenPoint', 'Press a keyboard shortcut or key (e.g. "Ctrl+Tab", "Alt+Tab", "Ctrl+L", "Enter").', z.object({ keys: Short(40) }).strict()),
  'dev.grep': tool(0, 'resultsWindow', 'Search text or symbols in code files inside allowed folders.', z.object({ query: Short(120), folderHint: Short(60).nullable().default(null), extensions: z.array(z.string().regex(/^[a-z0-9]{1,8}$/i)).max(8).default([]) }).strict()),
  'dev.run': tool(1, 'home', 'Run a safe read-only dev check inside an allowed folder.', z.object({ check: z.enum(['git_status', 'git_diff', 'git_log', 'npm_test', 'npm_typecheck']), folderHint: Short(60).nullable().default(null) }).strict()),
  // T1 to start: every single action inside the loop is judged on its own by judgeAct below.
  'shell.run': tool(2, 'home', 'Run one PowerShell command as the normal user: system info, files, git, scripts, processes. Never administrator.', z.object({ command: Short(2000) }).strict()),
  'file.delete': tool(2, 'resultsWindow', 'Move a result file to the Recycle Bin.', z.object({ ref: Ref }).strict()),
  'agent.do': tool(1, 'home', 'Operate any app or website on this PC step by step to reach a goal. Also shows the user where something is.', z.object({ goal: Short(4000) }).strict()),
  'code.write': tool(1, 'home', 'Build something new: a game, web page, tool or script. Makes its own folder, tries it out and opens it. where only when the user names one.', z.object({ what: Short(4000), name: Short(40), where: Where.optional() }).strict()),
  'code.change': tool(1, 'home', 'Change something you built before ("make the snake faster", "add a menu"). name only when it is not the last one.', z.object({ what: Short(4000), name: Short(40).optional() }).strict()),
  'mail.draft': tool(1, 'screenPoint', 'Write an email: opens it ready to send in the mail page of the user. You write subject and full body. to = the name or address as said.', z.object({ to: Short(120).optional(), subject: Short(200), body: Short(4000) }).strict()),
  'folder.open': tool(1, 'screenPoint', 'Open a folder on screen by its name (Downloads, Desktop, Taxes...).', z.object({ name: Short(80) }).strict()),
  'folder.create': tool(1, 'screenPoint', 'Make a new empty folder.', z.object({ name: Short(60), where: Where.default('desktop') }).strict()),
} as const;

export type ToolName = keyof typeof catalog;
export type Step = { tool: ToolName; args: Record<string, unknown> };
export const isTool = (t: string): t is ToolName => Object.hasOwn(catalog, t);

/** Tools whose result is a result set that "$prev" and "r1".."r5" can point at. */
export const RESULT_TOOLS: ToolName[] = ['file.search', 'web.find', 'web.search', 'media.search', 'device.discover', 'device.list', 'schedule.list', 'window.list', 'dev.grep'];

// T3, never a tool of its own: administrator rights, payments, passwords, silent capture, keylogging.
export const T3 = ['admin', 'payment', 'password', 'screenshot', 'keylog'];

// ---------- dynamic tiers (devices) ----------

export const RISKY_KINDS = new Set(['lock', 'garage', 'door', 'gate']);

// Enter can send a half-written message in whatever window is in front, and Win+R opens a command line.
export const RISKY_KEYS = /^(alt\+f4|ctrl\+w|ctrl\+shift\+w|ctrl\+q|(shift\+)?(delete|del)|(ctrl\+|alt\+|shift\+)?enter|(win|windows|super)\+(r|x))$/i;

/** Tier of one step. Unlocking, opening doors/garages, and closing/destructive keys always need a confirm. */
export function tierOf(step: Step, deviceKind?: string): Tier {
  const base = catalog[step.tool].tier;
  if (step.tool === 'ui.key') {
    const keys = String(step.args.keys ?? '').replace(/\s+/g, '');
    return RISKY_KEYS.test(keys) ? 2 : base;
  }
  if (step.tool !== 'device.set') return base;
  const { capability, value } = step.args as { capability: Capability; value: unknown };
  if (capability === 'lock') {
    // Whatever form the value takes (false, 0, "false", "open"...), if it is not clearly "locked", it needs a Yes.
    try {
      if (clampValue('lock', value) === false) return 2;
    } catch {
      return 2;
    }
  }
  if (deviceKind && RISKY_KINDS.has(deviceKind) && capability !== 'lock') return 2;
  return base;
}

/** A schedule may only hold a step that would run without a question. With Full control that is nearly everything. */
export function checkScheduledStep(step: { tool: string; args: unknown } | null, deviceKind?: string, full = false): string | null {
  if (!step) return null;
  if (!isTool(step.tool) || step.tool.startsWith('schedule.')) return 'unknown-or-nested';
  const parsed = catalog[step.tool].args.safeParse(step.args);
  if (!parsed.success) return 'bad-args';
  if (Object.values(step.args as object).some(isRef)) return 'ref-in-schedule';
  const args = parsed.data as Record<string, unknown>;
  if (tierOf({ tool: step.tool, args }, deviceKind) < 2) return null;
  const free = full && step.tool !== 'device.set' && (step.tool !== 'shell.run' || judgeCommand(String(args.command), true).mode === 'auto');
  return free ? null : 'needs-confirm';
}

// ---------- agent loop: one verdict per action. The model never gets a say in this. ----------

/** One element of the active window, as Windows reports it. Names and values are untrusted text. */
export interface SceneEl {
  id: number;
  type: string; // UI Automation control type: Button, Edit, ListItem...
  name: string;
  value?: string;
  enabled: boolean;
  focused?: boolean;
  password?: boolean;
}
/** The field that Enter would act on. */
export type Field = { name: string; type: string; text: string };

export type Act =
  | { do: 'run'; command: string }
  | { do: 'open'; app: string; mine?: boolean }
  | { do: 'focus'; window: string }
  | { do: 'click'; id: number; button: 'left' | 'right' | 'double' }
  | { do: 'type'; id?: number; text: string; clear: boolean }
  | { do: 'key'; keys: string }
  | { do: 'scroll'; dir: 'up' | 'down' }
  | { do: 'see'; target: string }
  | { do: 'point'; id: number; say: string }
  | { do: 'wait' }
  | { do: 'read'; find?: string }
  | { do: 'user'; say: string }
  | { do: 'done'; say: string; show?: boolean }
  | { do: 'stuck'; say: string };

/** Not a dead end: the loop tells the model to use "run" instead. */
export const TERMINAL = 'use run';
/** Not a dead end either: the user types it, then he carries on. */
export const PASSWORD = 'Type your password there. I never see it.';
export type ActVerdict = { mode: 'auto' } | { mode: 'confirm' | 'refuse'; reason: string };

/** Administrator consoles: off limits in every mode. Matched against the process name. */
const ADMIN_APP = /^(regedit|mmc|consent|credentialuibroker|securityhealthui)$/i;
const TERMINALS = /^(windowsterminal|openconsole|conhost|cmd|powershell|powershell_ise|pwsh|wsl|bash|mintty|putty)$/i;
const VAULT = /\b(1password|bitwarden|keepass(xc)?|lastpass|dashlane)\b/i;
const NO_ADMIN = "That needs administrator rights. I don't do those.";
const NO_VAULT = "That's your password manager. Turn on Full control if you want me in there.";
/** What a password manager shows is not sent to the brain until the user agreed. */
export const isVault = (app: string) => VAULT.test(app);

// These lists catch honest mistakes and obvious tricks; they are not a sandbox. The real wall is that nothing runs elevated.
const ELEVATED =
  /\brunas\b|(^|[;|&({\n])\s*g?sudo\b|\bpsexec|\bnet1?\s+(user|localgroup|accounts)\b|\b(add|new|remove|set)-local(user|group)|\bbcdedit\b|\bdiskpart\b|\bformat(-volume|\.com)?\s+[a-z]:|\bformat-volume\b|\b(set|add)-mppreference\b|\b(add|delete|import|(set|new|remove|rename|clear)-item(property)?)\b[^\n]*(\bhklm\b|hkey_local_machine)|\bvssadmin\b|\bcipher\s+\/w|\btakeown\b|\bsc(\.exe)?\s+(create|config|delete|stop)\b|\b(new|set|stop)-service\b|\bset-executionpolicy\b(?![^\n]*-scope\s+(process|currentuser))|\bnetsh\b[^\n]*\b(set|add|delete|reset|import)\b|\/rl\s+highest/i;
const NEEDS_TAP = [
  /\b(remove-item|rm|ri|del|erase|rd|rmdir|unlink|clear-content|clear-recyclebin|rimraf|shred)\b|[.:]delete\(|deletefile|deletedirectory/i, // gone for good, unlike Recycle
  /\b(stop|restart)-computer\b|\bshutdown\b|\blogoff\b/i,
  /\bgit\s+(push\b.*(--force|-f\b)|reset\s+--hard|clean\b)/i,
  /-e(nc|ncodedcommand)?\s+[a-z0-9+/=]{16,}|frombase64string|\biex\b|invoke-expression/i, // hides what it does
  /\.ssh\b|\.aws\b|\.gnupg\b|\.env\b|login data|\bcookies\b|\bcmdkey\b|\bvaultcmd\b|credential|user data\\|key=clear|\bset-executionpolicy\b/i, // secrets, and lowering the guard
  /\b(curl|wget|iwr|irm|invoke-(webrequest|restmethod))\b.*(\s-(f|t|d|x|method|body|infile)\b|--(data|form|upload|request)|\b(post|put)\b)/i, // sends data out
  /\bsend-mailmessage\b|\bupload(file|string|data|values)(async|taskasync)?\b|\b(curl|wget|iwr|irm|invoke-(webrequest|restmethod))\b.*(\$\(|https?:\/\/\S*\$|get-content)|\b(scp|sftp|ftp)\b/i, // so does this
  /\brobocopy\b.*\/(mir|purge|move?)\b/i, // deletes what is not in the other folder
  /\bschtasks\b|register-scheduledtask|currentversion\\run|\\startup\b/i, // keeps running after today
];

/** auto, one tap, or never, for a PowerShell command. full = the user turned on Full control. */
export function judgeCommand(command: string, full: boolean): ActVerdict {
  if (ELEVATED.test(command)) return { mode: 'refuse', reason: NO_ADMIN };
  if (!full || NEEDS_TAP.some((r) => r.test(command))) return { mode: 'confirm', reason: `Run: ${command}` };
  return { mode: 'auto' };
}
const MONEY = /\b(pay|pay now|buy|buy now|purchase|place (your |the )?order|order now|check ?out|transfer|send money|donate|subscribe|withdraw|deposit)\b/i;
const RISKY_CLICK =
  /\b(send|reply all|submit|post|publish|share|tweet|delete|remove|discard|erase|clear (all|history|data)|empty|trash|uninstall|install|run|update now|restart|shut ?down|reset|format|accept|agree|allow|approve|authori[sz]e|grant|confirm|yes|ok|sign (out|in|up)|log ?(out|in|off)|unsubscribe|leave|block|report|call|video call|join|merge|deploy|save changes|replace|overwrite|don'?t save|close account|deactivate)\b/i;
/** Rows hold other people's text ("send me the file"), so only a short row name can be a command. */
const ROWS = new Set(['ListItem', 'DataItem', 'TreeItem', 'TabItem', 'Text', 'Document', 'Group']);
const FIELDS = new Set(['Edit', 'ComboBox', 'Document']);
const SEARCHY = /\b(search|find|filter|address|url|look up|go to)\b/i;
const SAFE_KEYS = /^(tab|shift\+tab|escape|esc|up|down|left|right|pageup|pagedown|home|end|backspace|ctrl\+[aflkt]|ctrl\+(shift\+)?tab|alt\+(left|right))$/i;

type ActCtx = { app: string; title: string; el: SceneEl | null; field: Field | null; full?: boolean };

/** auto, one tap on Yes, or never. Decided from what Windows says the element is, not from what the model says it is doing. */
export function judgeAct(act: Act, s: ActCtx): ActVerdict {
  if (act.do === 'run') return judgeCommand(act.command, !!s.full);
  const v = judgeUi(act, s);
  if (!s.full || v.mode === 'refuse') return v;
  // Full control: he sends, deletes and installs without asking. Spending money still takes one tap, and
  // Enter or a vague button ("OK", no name) can place an order when the page is a checkout.
  const always = v.mode === 'confirm' && (v.reason.startsWith(PAYS) || v.reason === LEAK || FINAL.test(v.reason) || v.reason.startsWith('Run: ') || PAY_PAGE.test(s.title));
  return always ? v : { mode: 'auto' };
}

const PAY_PAGE = new RegExp(`${MONEY.source}|\\b(cart|basket|payments?|billing|banking)\\b`, 'i');
const PAYS = 'This spends money';
/** No way back, or it hits everything that is open. */
const FINAL = /\b(forever|permanent(ly)?|empty|erase|reset|format|restart|shut ?down)\b|shift\+del/i;
const LEAK = 'Open a long web address. It can carry your data out';
/** Text from a page could make him put a file or a code into an address. Long ones the user did not give are shown first. */
export const leaks = (url: string, userText = '') => URL.canParse(url) && plain(new URL(url).pathname + new URL(url).search + new URL(url).hash).length > 300 && !userText.includes(url);
const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

function judgeUi(act: Exclude<Act, { do: 'run' }>, s: ActCtx): ActVerdict {
  const app = s.app.replace(/\.exe$/i, '');
  if (act.do === 'open') {
    if (/\b(registry|regedit)\b/i.test(act.app)) return { mode: 'refuse', reason: NO_ADMIN };
    if (leaks(act.app)) return { mode: 'confirm', reason: LEAK };
    return !s.full && VAULT.test(act.app) ? { mode: 'refuse', reason: NO_VAULT } : { mode: 'auto' };
  }
  if (act.do !== 'click' && act.do !== 'type' && act.do !== 'key' && act.do !== 'see') return { mode: 'auto' };
  if (ADMIN_APP.test(app) || (TERMINALS.test(app) && /^administrator\b/i.test(s.title))) return { mode: 'refuse', reason: NO_ADMIN };
  if (!s.full && VAULT.test(app)) return { mode: 'refuse', reason: NO_VAULT };
  if (/^explorer$/i.test(app) && /^run$/i.test(s.title.trim())) return { mode: 'refuse', reason: TERMINAL };
  if (TERMINALS.test(app)) {
    if (!s.full) return { mode: 'refuse', reason: TERMINAL };
    // Text typed here runs as a command, so the command rules apply to it.
    if (act.do === 'type') return judgeCommand(act.text, true);
    return act.do === 'key' && s.field?.text ? judgeCommand(s.field.text, true) : { mode: 'auto' };
  }
  if (act.do === 'type') {
    if (s.el?.password || (!s.el && /password|passcode|pin\b/i.test(s.field?.name ?? ''))) return { mode: 'refuse', reason: PASSWORD };
    return { mode: 'auto' }; // text in a box does nothing until Enter or a button
  }
  if (act.do === 'click') {
    const name = (s.el?.name ?? '').replace(/\s+/g, ' ').trim();
    const type = s.el?.type ?? '';
    if (FIELDS.has(type)) return { mode: 'auto' }; // clicking a text field only focuses it
    if (ROWS.has(type) && name.length > 30) return { mode: 'auto' };
    if (MONEY.test(name)) return { mode: 'confirm', reason: `${PAYS}: click "${name.slice(0, 80)}"` };
    if (!name) return { mode: 'confirm', reason: 'Click a button with no name' };
    return RISKY_CLICK.test(name) ? { mode: 'confirm', reason: `Click "${name.slice(0, 80)}"` } : { mode: 'auto' };
  }
  if (act.do === 'key') {
    const keys = act.keys.replace(/\s+/g, '').replace(/^control\+/i, 'ctrl+');
    if (/^(win|windows|super)\+(r|x)$/i.test(keys)) return { mode: 'refuse', reason: TERMINAL }; // both lead to a command line
    if (SAFE_KEYS.test(keys)) return { mode: 'auto' };
    if (/^(enter|return)$/i.test(keys) && s.field && SEARCHY.test(s.field.name)) return { mode: 'auto' };
    return { mode: 'confirm', reason: /enter|return/i.test(keys) ? 'Press Enter, which may send this' : `Press ${act.keys}` };
  }
  return { mode: 'auto' }; // see: looking is free, its click is judged by the loop
}

// ---------- device values: clamp in code ----------

export const MODES = ['off', 'cool', 'heat', 'auto', 'fan', 'dry'] as const;

/** Clamp/normalize a device value; throws on nonsense. */
export function clampValue(cap: Capability, raw: unknown): boolean | number | string {
  const num = (lo: number, hi: number, int = true) => {
    const n = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error('bad-value');
    const c = Math.min(hi, Math.max(lo, n));
    return int ? Math.round(c) : Math.round(c * 2) / 2;
  };
  const bool = () => {
    if (typeof raw === 'boolean') return raw;
    if (raw === 'on' || raw === 'true' || raw === 1 || raw === 'locked' || raw === 'lock') return true;
    if (raw === 'off' || raw === 'false' || raw === 0 || raw === 'unlocked' || raw === 'unlock') return false;
    throw new Error('bad-value');
  };
  switch (cap) {
    case 'power':
    case 'mute':
    case 'lock':
      return bool();
    case 'brightness':
    case 'volume':
    case 'position':
      return num(0, 100);
    case 'colorTemp':
      return num(2000, 6500); // kelvin
    case 'targetTemp':
      return num(16, 30, false); // celsius, half steps
    case 'fanSpeed':
      return num(0, 5);
    case 'channel':
      return num(1, 9999);
    case 'color': {
      const s = String(raw).trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(s)) return s;
      const named: Record<string, string> = { red: '#ff3b30', green: '#34c759', blue: '#007aff', warm: '#ffb46b', white: '#ffffff', purple: '#af52de', orange: '#ff9500', pink: '#ff6fb1', yellow: '#ffd60a' };
      if (named[s]) return named[s];
      throw new Error('bad-value');
    }
    case 'mode': {
      const s = String(raw).toLowerCase();
      if ((MODES as readonly string[]).includes(s)) return s;
      throw new Error('bad-value');
    }
    case 'input': {
      const s = String(raw).trim();
      if (/^[\w .-]{1,20}$/.test(s)) return s;
      throw new Error('bad-value');
    }
  }
}

// ---------- file path guard ----------

const WIN = process.platform === 'win32';
const norm = (p: string) => (WIN ? p.toLowerCase() : p);

const DENY_SEGMENTS = ['.ssh', '.aws', '.gnupg', '.git', 'appdata', 'windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin', 'system volume information', '1password', 'bitwarden', 'keepass', 'keepassxc', 'lastpass', 'dashlane', 'node_modules'];
const DENY_PATH_PARTS = ['google\\chrome\\user data', 'microsoft\\edge\\user data', 'mozilla\\firefox\\profiles', 'bravesoftware', 'google/chrome', 'firefox/profiles'];
const DENY_NAME = /(\.pem|\.key|\.kdbx|\.pfx|\.p12|\.ppk)$|^\.env|^id_(rsa|dsa|ecdsa|ed25519)|credentials|secret/i;

/** True if any part of this path is on the denylist. Case-insensitive on Windows. */
export function isDenied(p: string): boolean {
  const n = p.toLowerCase();
  const segs = n.split(/[\\/]+/);
  if (segs.some((s) => DENY_SEGMENTS.includes(s))) return true;
  if (DENY_PATH_PARTS.some((d) => n.includes(d))) return true;
  return DENY_NAME.test(basename(p));
}

export function isInside(child: string, root: string): boolean {
  const c = norm(child);
  const r = norm(root).replace(/[\\/]+$/, '');
  return c === r || c.startsWith(r + sep) || c.startsWith(r + '/');
}

export const isHiddenName = (p: string) => basename(p).startsWith('.');
export const ATTR = { HIDDEN: 0x2, SYSTEM: 0x4, REPARSE: 0x400, OFFLINE: 0x1000, RECALL_ON_OPEN: 0x40000, RECALL_ON_DATA: 0x400000 };

export type PathCheck = { ok: true; real: string } | { ok: false; reason: 'missing' | 'outside' | 'denied' | 'hidden' };

/**
 * Resolve with realpath (follows symlinks and junctions) and check the REAL path against roots and denylist,
 * so a link can never lead outside the allowed roots. Hidden/system only if the user named the exact file.
 */
export async function guardPath(p: string, roots: string[], opts: { attrs?: number; exactNamed?: boolean } = {}): Promise<PathCheck> {
  let real: string;
  try {
    real = await realpath(p);
  } catch {
    return { ok: false, reason: 'missing' };
  }
  const realRoots = await Promise.all(roots.map((r) => realpath(r).catch(() => r)));
  if (!realRoots.some((r) => isInside(real, r))) return { ok: false, reason: 'outside' };
  if (isDenied(p) || isDenied(real)) return { ok: false, reason: 'denied' };
  const hidden = isHiddenName(real) || ((opts.attrs ?? 0) & (ATTR.HIDDEN | ATTR.SYSTEM)) !== 0;
  if (hidden && !opts.exactNamed) return { ok: false, reason: 'hidden' };
  return { ok: true, real };
}

/** Destination folder for copy/move: an allowed root picked by its folder name, plus an optional subfolder. */
export function resolveDestRoot(dest: string, roots: string[]): string | null {
  const [head, ...rest] = dest.split(/[\\/]/).filter(Boolean);
  if (!head || rest.some((s) => s === '..' || s === '.')) return null;
  const root = roots.find((r) => norm(basename(r)) === norm(head) || norm(basename(r)) === norm(head.replace(/^my\s+/i, '')));
  return root ? join(root, ...rest) : null;
}

// ---------- IP classification (web SSRF + device LAN rules) ----------

function v4(ip: string): number[] | null {
  const m = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  return m ? m.slice(1).map(Number) : null;
}

export function ipClass(ip: string): 'loopback' | 'private' | 'linklocal' | 'public' | 'reserved' {
  const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipClass(mapped[1]);
  // IPv4-mapped in hex form (URL parsing turns ::ffff:127.0.0.1 into ::ffff:7f00:1).
  const hex = ip.toLowerCase().match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return ipClass(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  // IPv4-compatible (::a.b.c.d, ::xxxx:xxxx) and NAT64 (64:ff9b::/96) can reach IPv4 hosts: never public.
  if ((/^::[0-9a-f.:]+$/i.test(ip) && ip !== '::1') || /^64:ff9b:/i.test(ip)) return 'reserved';
  const o = v4(ip);
  if (o) {
    const [a, b] = o;
    if (a === 127) return 'loopback';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
    if (a === 169 && b === 254) return 'linklocal';
    if (a === 0 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))) return 'reserved';
    return 'public';
  }
  const s = ip.toLowerCase();
  if (s === '::1') return 'loopback';
  if (s === '::') return 'reserved';
  if (/^f[cd]/.test(s)) return 'private';
  if (/^fe[89ab]/.test(s)) return 'linklocal';
  if (/^ff/.test(s)) return 'reserved';
  return 'public';
}

type Resolver = (host: string) => Promise<string[]>;
const dnsAll: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

// ---------- web guard ----------

export class PolicyError extends Error {}

/** https only (http upgraded), no credentials, no local/private targets, also after DNS. */
export async function guardUrl(raw: string, resolve: Resolver = dnsAll): Promise<URL> {
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new PolicyError('bad-url');
  }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:') throw new PolicyError('not-https');
  if (u.username || u.password) throw new PolicyError('credentials-in-url');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !isIP(host))
    throw new PolicyError('local-host');
  const ips = isIP(host) ? [host] : await resolve(host).catch(() => {
    throw new PolicyError('dns-failed');
  });
  if (ips.length === 0 || ips.some((ip) => ipClass(ip) !== 'public')) throw new PolicyError('private-address');
  return u;
}

/** Device hosts come from the registry only, and must be on the laptop or the LAN. Public addresses are refused. */
export async function guardLanHost(host: string, resolve: Resolver = dnsAll): Promise<void> {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  const ips = isIP(h) ? [h] : await resolve(h).catch(() => {
    throw new PolicyError('dns-failed');
  });
  if (ips.length === 0 || ips.some((ip) => ipClass(ip) === 'public' || ipClass(ip) === 'reserved')) throw new PolicyError('not-lan');
}

export const WELL_KNOWN = new Set([
  'amazon.com', 'ebay.com', 'walmart.com', 'target.com', 'bestbuy.com', 'ikea.com', 'etsy.com', 'stripe.com', 'github.com',
  'wikipedia.org', 'youtube.com', 'reddit.com', 'nytimes.com', 'bbc.com', 'bbc.co.uk', 'theguardian.com', 'apple.com',
  'microsoft.com', 'google.com', 'stackoverflow.com', 'imdb.com', 'netflix.com', 'spotify.com', 'npmjs.com', 'mozilla.org',
]);

/** Normalize a spoken site into a domain and decide: auto (named or well known) or confirm (unfamiliar). */
export function judgeSite(site: string, userText: string): { domain: string; needsConfirm: boolean } {
  let domain = site.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!domain.includes('.')) domain = `${domain.replace(/[^a-z0-9-]/g, '')}.com`;
  const label = domain.split('.').slice(-2, -1)[0] ?? domain;
  const named = label.length >= 3 && userText.toLowerCase().includes(label);
  return { domain, needsConfirm: !(named || WELL_KNOWN.has(domain)) };
}

/** Loose block on logins, payments and form posts while browsing. Only a site's own search box may be typed into. */
export const isSearchBoxSelector = 'input[type=search], [role=searchbox], input[placeholder*="search" i], input[aria-label*="search" i], input[name=q]';

// ---------- daily caps ----------

export function useCap(dir: string, kind: 'browser' | 'serp', limit: number, today = new Date().toISOString().slice(0, 10)): void {
  const file = join(dir, 'caps.json');
  let data: { day: string; browser: number; serp: number } = { day: today, browser: 0, serp: 0 };
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'));
    if (d.day === today) data = { ...data, ...d };
  } catch {
    // first use today
  }
  if (data[kind] >= limit) throw new PolicyError(`cap-${kind}`);
  data[kind]++;
  writeFileSync(file, JSON.stringify(data));
}

// ---------- confirms: single use, bound to the request, 60 s, memory only (never survive a restart) ----------

export interface PendingConfirm {
  id: string;
  requestId: string;
  expires: number;
  fingerprint: string; // paths+sizes+targets at plan time, re-checked at confirm time
}

const confirms = new Map<string, PendingConfirm>();

export function createConfirm(id: string, requestId: string, fingerprint: string, now = Date.now()): PendingConfirm {
  const c = { id, requestId, fingerprint, expires: now + 60_000 };
  confirms.set(id, c);
  return c;
}

/** Consumes the confirm. Returns why it was rejected, or null if it may proceed. */
export function takeConfirm(id: string, requestId: string, currentFingerprint: string, now = Date.now()): null | 'unknown' | 'other-request' | 'expired' | 'changed' {
  const c = confirms.get(id);
  if (!c) return 'unknown'; // second tap, restart, or never existed
  if (c.requestId !== requestId) return 'other-request'; // does not burn the real request's confirm
  confirms.delete(id);
  if (now > c.expires) return 'expired';
  if (c.fingerprint !== currentFingerprint) return 'changed';
  return null;
}

export const dropConfirms = () => confirms.clear();

// ---------- per-step verdict ----------

export type Verdict = { mode: 'auto' | 'confirm' } | { mode: 'refuse'; reason: string };

/** auto (T0/T1), confirm (T2, or an unfamiliar site), refuse (T3 or a rule broken). */
export function judgeStep(step: Step, ctx: { userText: string; deviceKind?: string; full?: boolean; watch?: boolean }): Verdict {
  if (!isTool(step.tool)) return { mode: 'refuse', reason: 'not-in-catalog' };
  const tier = tierOf(step, ctx.deviceKind);
  if (tier >= 3) return { mode: 'refuse', reason: 't3' };
  if (step.tool === 'shell.run') {
    const v = judgeCommand(String(step.args.command), !!ctx.full);
    return v.mode === 'refuse' ? v : { mode: v.mode };
  }
  if (step.tool === 'schedule.add') {
    const bad = checkScheduledStep(step.args.step as { tool: string; args: unknown } | null, ctx.deviceKind, ctx.full);
    if (bad) return { mode: 'refuse', reason: `schedule-${bad}` };
    // It would fire later as a PC request, with Full control. The watch must never get that.
    if (ctx.watch && (step.args.step as { tool?: string } | null)?.tool === 'agent.do') return { mode: 'refuse', reason: 'watch-schedule' };
  }
  if (step.tool === 'app.launch' && /\b(registry|regedit)\b/i.test(String(step.args.name))) return { mode: 'refuse', reason: 'admin' };
  if (typeof step.args.url === 'string' && leaks(step.args.url, ctx.userText)) return { mode: 'confirm' };
  // These run whatever the project's own scripts say.
  if (!ctx.full && step.tool === 'dev.run' && /^npm/.test(String(step.args.check))) return { mode: 'confirm' };
  if (!ctx.full && step.tool === 'web.find' && judgeSite(String(step.args.site), ctx.userText).needsConfirm) return { mode: 'confirm' };
  // A url the model wrote (not a result ref) can come from text in a file or page: unknown hosts the user never named ask first.
  if (!ctx.full && typeof step.args.url === 'string' && judgeSite(step.args.url, ctx.userText).needsConfirm) return { mode: 'confirm' };
  // The user's own words asked to look at the screen: that is the consent, no extra sheet.
  if (step.tool === 'screen.look' && asksForScreen(ctx.userText)) return { mode: 'auto' };
  // Full control covers this PC. Doors and locks are the front door of a home: always a tap.
  return { mode: tier === 2 && !(ctx.full && step.tool !== 'device.set') ? 'confirm' : 'auto' };
}

/** "read my screen", "what's on my screen", "what am I looking at", "explain this error". */
export const asksForScreen = (text: string) =>
  /\b(my screen|the screen|this screen|on screen|my display|my monitor)\b|what am i looking at|what('?s| is) (this|that) (error|page|window|thing)|read (this|that)\b|look at (this|that)\b/i.test(text);

/** Only a question about the screen, so no plan is needed. "Close the popup on my screen" is a task, not a question. */
export const onlyLooks = (text: string) =>
  asksForScreen(text) &&
  text.length < 200 &&
  !/\b(click|press|tap|open|close|type|send|text|message|e?mail|reply|move|drag|scroll|delete|remove|save|copy|play|turn|remind|write|create|make|fix|install|download|buy|book|post|fill|change|switch|record|dim|undim|bright(en|er|ness)?|dark(en|er)?|restore)\b/i.test(text);

/** "turn off the lamp", "lights on", "switch the fan off": plain on/off needs no brain. Returns the device words and the state. */
export function parseQuickPower(text: string): { device: string; on: boolean } | null {
  const t = text.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\b(hey|couch|please|pls|can you|could you|would you|for me|now|real quick)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const ok = (device: string, state: string) =>
    device.split(' ').length <= 4 && !/\b(and|then|after|at|in|every|when|if|show|video|music|song)\b/.test(device) ? { device, on: state === 'on' } : null;
  let m = /^(?:turn|switch|shut|put) (on|off) (?:the |my |all the |all )?(.+)$/.exec(t);
  if (m) return ok(m[2], m[1]);
  // "close the light" / "open the fan": common Indian English for off/on. Only kept when the words name a device.
  m = /^(close|kill|open) (?:the |my |all the |all )?(.+)$/.exec(t);
  if (m) return ok(m[2], m[1] === 'open' ? 'on' : 'off');
  m = /^(?:(?:turn|switch|shut|put) )?(?:the |my |all the |all )?(.+?) (on|off)$/.exec(t);
  return m ? ok(m[1], m[2]) : null;
}

/** Asked for another moment than now: never start it early. */
export const FOR_LATER = /\b(every|daily|weekly|weekdays?|tomorrow|tonight|later|remind|timer|alarm|schedule|when|in (\d+|an?|half) \w+|at \d|(on )?(mon|tues|wednes|thurs|fri|satur|sun)days?)\b/i;

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, half: 0.5 };

/**
 * Everyday commands with one obvious meaning, answered by code: instant, and no brain call.
 * Anything with more to it ("dim the lights and play jazz") returns null and goes to the brain.
 * The steps still pass judgeStep like any plan.
 */
export function quickSteps(text: string): Step[] | null {
  // A written-out path: only the agent can use one, the file tools take search results.
  if (/(^|[\s"'])[a-z]:[\\/]/i.test(text) && !FOR_LATER.test(text)) return [{ tool: 'agent.do', args: { goal: text.slice(0, 4000) } }];
  const t = text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/^(hey|hi|yo|ok|okay)\b[ ,]*(stick\b[ ,]*)?/, '')
    .replace(/\b(couch|please|pls|can you|could you|would you|for me|real quick)\b/g, ' ')
    .replace(/[^a-z0-9%' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let m: RegExpExecArray | null;
  // Messages always go through an app: straight to the agent, no planning call first.
  if (/^(text|message|whatsapp|dm|reply to) (?!to speech|me\b|size|file)\S+ \S+/.test(t) && !FOR_LATER.test(text)) return [{ tool: 'agent.do', args: { goal: text.trim().slice(0, 4000) } }];
  // folders
  if ((m = /^(?:open|show|go to)(?: up| me)? (?:the |my )?(?:(downloads?|documents?|desktop|pictures)(?: folder)?|(.{2,60}) folder)$/.exec(t))) return [{ tool: 'folder.open', args: { name: m[1]?.replace(/^(download|document)$/, '$1s') ?? m[2] } }];
  if ((m = /^(?:make|create|add)(?: me)?(?: a| an)?(?: new)? folder (?:called|named) (.{1,60}?)(?: (?:on|in|inside) (?:the |my )?(desktop|documents|downloads)(?: folder)?)?$/i.exec(text.trim().replace(/[.!]+$/, ''))) && !/\b(and|then|with|inside)\b/i.test(m[1]))
    return [{ tool: 'folder.create', args: { name: m[1].replace(/^["']|["']$/g, ''), where: m[2]?.toLowerCase() ?? 'desktop' } }];
  // player
  if ((m = /^(pause|resume|stop|unpause)( (it|that|the (video|music|song|player)))?$/.exec(t)))
    return [{ tool: 'media.control', args: { action: m[1] === 'unpause' ? 'resume' : m[1] } }];
  if ((m = /^(?:set )?(?:the )?volume (?:to |at )?(\d{1,3})(?: ?%| percent)?$/.exec(t)))
    return [{ tool: 'media.control', args: { action: 'volume', level: Math.min(100, Number(m[1])) } }];
  // "play tame impala on youtube music": search and play, no brain. Vague asks ("play something") go to the brain, which knows the taste.
  if ((m = /^(?:play|put on) (?:some )?(.{2,80}?) (?:on|in|from) (youtube music|yt music|youtube)$/.exec(t)) && !/^(something|anything|a song|music|songs|videos?|whatever|stuff)$/.test(m[1]))
    return [
      { tool: 'media.search', args: { query: m[1], kind: m[2] === 'youtube' ? 'video' : 'song' } },
      { tool: 'media.play', args: { ref: '$prev' } },
    ];
  // screen dimming (the screen only: "dim the lights" is a device)
  if (/^(undim|brighten|restore) (the |my )?screen( back)?$|^screen (back )?to normal$/.test(t)) return [{ tool: 'screen.dim', args: { level: 0 } }];
  if ((m = /^(?:dim|darken) (?:the |my )?(?:screen|display)(?: (?:to |by )?(\d{1,2})(?: ?%| percent)?)?$/.exec(t)))
    return [{ tool: 'screen.dim', args: { level: Math.min(85, m[1] ? Number(m[1]) : 50) } }];
  // real backlight: "reduce the brightness of my screen", "brightness to 30", "make the screen brighter"
  if (/\bbrightness\b|^make (the |my )?(screen|display) (brighter|darker|dimmer)$/.test(t) && !/\b(lights?|lamps?|bulbs?|and|then)\b/.test(t)) {
    if ((m = /\bbrightness (?:to |at )?(\d{1,3})(?: ?%| percent)?$|\bbrightness of (?:the |my )?(?:screen|display) to (\d{1,3})/.exec(t)))
      return [{ tool: 'screen.brightness', args: { level: Math.min(100, Math.max(5, Number(m[1] ?? m[2]))) } }];
    if (/\b(reduce|lower|decrease|down|dim|darker|dimmer|less)\b/.test(t)) return [{ tool: 'screen.brightness', args: { level: 'down' } }];
    if (/\b(increase|raise|up|brighter|more|full|max)\b/.test(t)) return [{ tool: 'screen.brightness', args: { level: /\b(full|max)\b/.test(t) ? 100 : 'up' } }];
  }
  // timers: "set a timer for 10 minutes", "remind me in 5 min to check the oven"
  if ((m = /^(?:set (?:a |an )?(?:timer|alarm|reminder)|remind me|timer)(?: for| in)? (\d+|a|an|one|two|three|four|five|ten|fifteen|twenty|thirty|half an?) ?(min|mins|minute|minutes|hour|hours|hr|hrs)(?: (?:to|that|about) (.+))?$/.exec(t))) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : WORDS[m[1].split(' ')[0]] ?? 1;
    const minutes = /^h/.test(m[2]) ? n * 60 : n;
    if (minutes > 0 && minutes <= 10080) return [{ tool: 'timer.set', args: { minutes, label: (m[3] ?? 'Timer').slice(0, 120) } }];
  }
  // notes: "take a note buy milk", "note: call the plumber"
  if ((m = /^(?:take a note|make a note|add a note|note down|note|jot down)(?: that| saying)? (.{2,500})$/.exec(t)))
    return [{ tool: 'note.add', args: { text: text.replace(/^.*?\b(note|jot down)\b[:,]?\s*(that |saying )?/i, '').trim().slice(0, 500) } }];
  // whole-PC volume and power, the watch remote's main commands: "volume up", "turn it down", "louder", "mute", "lock the pc"
  const vol = (dir: string, more: string) =>
    new RegExp(`^(?:turn (?:it |the (?:volume|sound) )?${dir}|turn ${dir} the (?:volume|sound)|(?:volume|sound) ${dir}|${more})$`).test(t);
  if (vol('up', 'louder|(?:increase|raise) (?:the )?(?:volume|sound)')) return [{ tool: 'system.volume', args: { action: 'up' } }];
  if (vol('down', 'quieter|softer|(?:decrease|lower|reduce) (?:the )?(?:volume|sound)')) return [{ tool: 'system.volume', args: { action: 'down' } }];
  if (/^(?:un)?mute(?: (?:it|the (?:pc|computer|laptop|sound|volume)))?$/.test(t)) return [{ tool: 'system.volume', args: { action: 'mute' } }];
  if (/^lock (?:the |my )?(?:pc|computer|laptop|screen)$/.test(t)) return [{ tool: 'system.lock', args: {} }];
  if (/^(?:put (?:the |my )?(?:pc|computer|laptop) to sleep|sleep (?:the |my )?(?:pc|computer|laptop))$/.test(t)) return [{ tool: 'system.sleep', args: {} }];
  // zero-LLM tabs, windows, scroll, and dev checks (instant for watch/desktop)
  if (/^(?:next|switch) tab$/.test(t)) return [{ tool: 'ui.key', args: { keys: 'Ctrl+Tab' } }];
  if (/^(?:prev|previous|last) tab$/.test(t)) return [{ tool: 'ui.key', args: { keys: 'Ctrl+Shift+Tab' } }];
  if (/^(?:alt tab|switch (?:app|window))$/.test(t)) return [{ tool: 'ui.key', args: { keys: 'Alt+Tab' } }];
  if (/^(?:list|show|what) (?:open )?windows(?: are open)?$/.test(t)) return [{ tool: 'window.list', args: {} }];
  if ((m = /^scroll (up|down)$/.exec(t))) return [{ tool: 'ui.scroll', args: { direction: m[1] as 'up' | 'down', amount: 3 } }];
  if (/^(?:check |run )?git status$/.test(t)) return [{ tool: 'dev.run', args: { check: 'git_status' } }];
  if (/^(?:check |run )?(?:the )?tests?$/.test(t)) return [{ tool: 'dev.run', args: { check: 'npm_test' } }];
  if (/^(?:check |run )?(?:the )?typecheck$/.test(t)) return [{ tool: 'dev.run', args: { check: 'npm_typecheck' } }];
  return null;
}

/**
 * "Open the DLC assignment" / "play some music": the model often plans only the search. Code adds the open or play,
 * so he does it instead of listing results. "in my browser" opens the file in the web browser.
 */
export function addOpen(steps: Step[], userText: string): Step[] {
  const last = steps[steps.length - 1];
  const browser = /\b(in|on|with) (my |the )?(web )?(browser|chrome|edge|firefox|brave)\b/i.test(userText);
  if (last?.tool === 'file.open' && browser && !last.args.browser) return [...steps.slice(0, -1), { ...last, args: { ...last.args, browser: true } }];
  if (steps.length >= 4) return steps;
  if (last?.tool === 'file.search' && /\b(open|show|pull up|bring up|give me|let me see)\b/i.test(userText))
    return [...steps, { tool: 'file.open', args: browser ? { ref: '$prev', browser: true } : { ref: '$prev' } }];
  if (last?.tool === 'media.search' && /\b(play|put on|listen|watch|start)\b/i.test(userText)) return [...steps, { tool: 'media.play', args: { ref: '$prev' } }];
  return steps;
}

const MORE_THAN_OPEN = /\b(?:and|then)\s+(?:then\s+)?(?:work|calculate|type|write|send|text|message|tell|find|search|look|play|make|create|add|set|turn|change|click|press|show|go|save|draw|book|post|reply|call|ask)\b/i;

/** "Open WhatsApp and text Mom hi": the app and the job are plain, so no planning call. Gives the app name to check. */
export const appJob = (text: string) =>
  /^(?:(?:hey|ok|couch|stick|please|can you)[ ,]+)*(?:open|launch|start)(?: up)? (.{2,40}?),? (?:and|then) (?:then )?(?:work out|calculate|type|write|text|message|send|reply|click|press|search|find)\b/i.exec(text)?.[1] ?? null;

/**
 * The planner writes its steps blind. These need to see what the step before them did,
 * so the plan becomes one agent task that looks after every step:
 * commands and app work mixed with other steps, and changes to existing code.
 */
export function toAgent(steps: Step[], userText: string): Step[] {
  const later = steps.find((s) => s.tool === 'schedule.add');
  if (later && steps.length > 1) {
    // "Every day at 9 open Spotify and play lofi", split into a schedule and a step for now: all of it belongs in the schedule.
    return [{ ...later, args: { ...later.args, step: { tool: 'agent.do', args: { goal: `It is time for this now, do it once: ${userText.slice(0, 3900)}` } } } }];
  }
  const has = (re: RegExp) => steps.some((s) => re.test(s.tool));
  const blind =
    (steps.length > 1 && has(/^(agent\.do|shell\.run)$/)) ||
    (has(/^web\.(find|read|open)$/) && steps.length + Number(/\b(and|then|tell me)\b/i.test(userText)) > 1 && /\b(browser|chrome|edge|firefox)\b/i.test(userText)) ||
    (has(/^dev\./) && /\b(fix|change|edit|update|refactor|debug|add|implement|rename|make|write)\b/i.test(userText));
  // "Open Calculator and work out 12 times 34" must not end at the open Calculator with a "Done".
  const onlyOpens = steps.length > 0 && steps.every((s) => s.tool === 'app.launch') && MORE_THAN_OPEN.test(userText);
  return blind || onlyOpens ? [{ tool: 'agent.do', args: { goal: userText.slice(0, 4000) } }] : steps;
}

/** Lookups with a limited view. When one finds nothing, the agent can still look on the whole PC or in a real browser. */
export const RETRY_AS_AGENT = new Set<ToolName>(['file.search', 'web.find', 'web.read', 'dev.grep', 'app.launch', 'window.focus', 'folder.open']);

/** "dim the lights" means real lights when one exists; "screen"/"display" always means the screen overlay. */
export function routeDim(steps: Step[], userText: string, lights: string[]): Step[] {
  const t = userText.toLowerCase();
  if (/\b(screen|display|monitor)\b/.test(t) || lights.length === 0 || !/\blights?\b|\blamps?\b/.test(t)) return steps;
  return steps.map((s): Step => {
    if (s.tool !== 'screen.dim') return s;
    const level = Number(s.args.level);
    // screen.dim level is "how dark"; brightness is the opposite. 0 = lights back on full. "lights" resolves to every light.
    return { tool: 'device.set', args: { device: lights.length === 1 ? lights[0] : 'lights', capability: 'brightness', value: level <= 0 ? 100 : Math.max(5, 100 - level) } };
  });
}

// ---------- picks: click or speech ----------

const ORDINALS: Record<string, number> = { first: 0, one: 0, '1': 0, '1st': 0, second: 1, two: 1, '2': 1, '2nd': 1, third: 2, three: 2, '3': 2, '3rd': 2, fourth: 3, four: 3, '4': 3, '4th': 3, fifth: 4, five: 4, '5': 4, '5th': 4, last: -1 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Index into items, 'none', or null when the speech is unrelated (a new request). */
export function parsePick(text: string, items: { detail?: string }[]): number | 'none' | null {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  if (/^(none|cancel|never ?mind|neither|no|nope|stop)( of (them|those))?( thanks)?$/.test(t)) return 'none';
  const month = MONTHS.findIndex((m) => t.includes(`from ${m}`) || t.includes(`in ${m}`));
  if (month >= 0 && /\bthe one\b/.test(t)) {
    const hit = items.findIndex((it) => it.detail && new RegExp(`\\b${MONTHS[month].slice(0, 3)}`, 'i').test(it.detail));
    return hit >= 0 ? hit : null;
  }
  const words = t.split(/\s+/);
  if (/\b(not|other|another|different|else)\b/.test(t)) return null; // "not that one", "the other one": ask again, never guess item 1
  if (words.length <= 5) {
    for (const w of words) {
      const i = ORDINALS[w];
      if (i === undefined) continue;
      const idx = i < 0 ? items.length - 1 : i;
      return idx < items.length ? idx : null;
    }
  }
  return null;
}
