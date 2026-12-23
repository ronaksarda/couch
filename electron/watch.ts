// Watch remote: a watch (or phone) browser on the LAN sends dictated text or recorded speech; it runs exactly like typed text.
// No Electron imports here (tests run it in plain Node). main.ts wires it to handleText, speech-to-text and the confirm flow.
import { execFile } from 'node:child_process';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { ipClass } from './policy';

export type WatchReply = { reply: string[]; heard?: string; confirm?: { id: string; summary: string } };
export type WatchTls = { pfx: Buffer; passphrase: string };

export interface WatchDeps {
  token: string;
  html: string;
  run(text: string): Promise<WatchReply>;
  /** Recorded speech from the watch mic: speech-to-text, then the same as run(). */
  hear(audio: Uint8Array, mime: string): Promise<WatchReply>;
  confirm(id: string, yes: boolean): Promise<WatchReply>;
  /** The laptop is already working on a request (typed or spoken there). */
  busy(): boolean;
  /** Show a 4-digit pairing code on the laptop, so nobody types the long token on a watch. */
  showPin(pin: string): void;
}

const MAX_BODY = 2048;
const MAX_AUDIO = 1_000_000; // about a minute of opus; the page stops at 10 s
const PER_MIN = 30; // a remote gets tapped a lot: tab, tab, tab
const PAIR_PER_MIN = 10;
const TIMEOUT_MS = 45_000;
const TOO_BIG = new Error('too-big');
const AUDIO = /^audio\/[\w.+-]+(;\s*codecs=[\w.,-]+)?$/;
const ROUTES = ['/cmd', '/audio', '/confirm', '/pin', '/pair'];
const PIN_MS = 120_000;
const PIN_TRIES = 10; // wrong codes in total, then pairing stays off until Couch restarts
const Cmd = z.object({ text: z.string().trim().min(1).max(300) });
const Pair = z.object({ pin: z.string().regex(/^\d{4}$/) });
const Confirm = z.object({ id: z.string().uuid(), yes: z.boolean() });

/** Only the laptop itself and the home network. */
export const lanOnly = (ip: string | undefined) => !!ip && (ipClass(ip) === 'loopback' || ipClass(ip) === 'private');

export type WatchEvent = { type: 'context'; mode?: 'default' | 'code' | 'browser' };
const sseClients = new Set<ServerResponse>();

/** Push the app context (which quick buttons fit) to any connected watch (no-op if none connected). */
export function pushWatchEvent(ev: WatchEvent): void {
  const payload = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch { sseClients.delete(res); }
  }
}

/** The address the watch has to open: this PC on the Wi-Fi, not a virtual network. */
export function lanAddress(nets = networkInterfaces()): string | null {
  const all = Object.entries(nets).flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && ipClass(a.address) === 'private').map((a) => ({ name, ip: a.address })));
  const real = all.filter((a) => !/vEthernet|WSL|Virtual|VMware|Tailscale|VPN|Hyper-V/i.test(a.name));
  return (real.find((a) => /wi-?fi|wlan/i.test(a.name)) ?? real[0] ?? all[0])?.ip ?? null;
}

/** Constant-time compare. Hashing first makes both sides the same length, so the length does not leak either. */
export function tokenOk(header: string | undefined, token: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(header ?? ''), h(`Bearer ${token}`));
}

function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= max) return void chunks.push(c);
      req.removeAllListeners('data');
      req.resume(); // drain the rest so the 413 still reaches the client
      reject(TOO_BIG);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function handler(d: WatchDeps): RequestListener {
  let inFlight = false;
  let confirmId = ''; // only a confirm this watch was shown can be answered from it
  let pin = '';
  let pinUntil = 0;
  let pinFails = 0;
  const limiter = (max: number) => {
    let hits: number[] = [];
    return () => {
      const now = Date.now();
      hits = hits.filter((t) => now - t < 60_000);
      return hits.length >= max || !hits.push(now);
    };
  };
  const limited = limiter(PER_MIN);
  const pairLimited = limiter(PAIR_PER_MIN); // its own count: asking for codes needs no token, so it must not block a paired watch

  return async (req, res) => {
    const t0 = Date.now();
    const send = (code: number, body: object | string) => {
      const html = typeof body === 'string';
      res.writeHead(code, { 'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store' });
      res.end(html ? body : JSON.stringify(body));
      console.log(`[couch] watch ${code} in ${Date.now() - t0} ms`); // never the text, the path or the headers
    };
    if (!lanOnly(req.socket.remoteAddress)) return send(403, { error: 'lan-only' });
    // A web page open in the user's browser may not talk to this server, only its own page.
    if (req.headers.origin && req.headers.origin.replace(/^https?:\/\//, '') !== req.headers.host) return send(403, { error: 'origin' });
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const path = parsedUrl.pathname;
    if (req.method === 'GET' && path === '/') return send(200, d.html);
    if (req.method === 'GET' && path === '/events') {
      const qTok = parsedUrl.searchParams.get('token');
      const auth = req.headers.authorization ?? (qTok ? `Bearer ${qTok}` : undefined);
      if (!tokenOk(auth, d.token)) return send(401, { error: 'token' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }
    if (req.method !== 'POST' || !ROUTES.includes(path)) return send(404, { error: 'not-found' });
    // Pairing: the laptop shows a code, the watch sends it back and gets the token. No token needed for these two.
    if (path === '/pin' || path === '/pair') {
      if (pinFails >= PIN_TRIES) return send(403, { error: 'pairing-locked' });
      if (pairLimited()) return send(429, { error: 'rate' });
      if (path === '/pin') {
        pin = String(randomInt(0, 10_000)).padStart(4, '0');
        pinUntil = Date.now() + PIN_MS;
        d.showPin(pin);
        return send(200, { ok: true });
      }
      let p;
      try {
        p = Pair.safeParse(JSON.parse((await readBody(req, MAX_BODY)).toString('utf8')));
      } catch {
        return send(400, { error: 'body' });
      }
      const ok = p.success && pin !== '' && Date.now() < pinUntil && p.data.pin === pin;
      pin = ''; // single use, right or wrong: a wrong guess needs a fresh code shown on the laptop
      if (!ok) return pinFails++, send(401, { error: 'pin' });
      return send(200, { token: d.token });
    }
    if (!tokenOk(req.headers.authorization, d.token)) return send(401, { error: 'token' });
    const mime = String(req.headers['content-type'] ?? '');
    if (path === '/audio' && !AUDIO.test(mime)) return send(415, { error: 'audio-type' });
    if (inFlight || d.busy()) return send(429, { error: 'busy' });
    if (limited()) return send(429, { error: 'rate' });
    inFlight = true; // set before any await: two taps at once never both get through
    let work: Promise<WatchReply> | null = null;
    try {
      let raw: Buffer;
      try {
        raw = await readBody(req, path === '/audio' ? MAX_AUDIO : MAX_BODY);
      } catch (e) {
        return send(e === TOO_BIG ? 413 : 400, { error: 'body' });
      }
      if (path === '/audio') {
        if (!raw.length) return send(400, { error: 'audio' });
        work = d.hear(new Uint8Array(raw), mime);
      } else {
        let json: unknown;
        try {
          json = JSON.parse(raw.toString('utf8'));
        } catch {
          return send(400, { error: 'body' });
        }
        if (path === '/cmd') {
          const p = Cmd.safeParse(json);
          if (!p.success) return send(400, { error: 'text' });
          work = d.run(p.data.text);
        } else {
          const p = Confirm.safeParse(json);
          if (!p.success) return send(400, { error: 'confirm' });
          if (p.data.id !== confirmId) return send(200, { reply: ['Expired, say it again.'] });
          confirmId = '';
          work = d.confirm(p.data.id, p.data.yes);
        }
      }
      const late = new Promise<WatchReply>((r) => setTimeout(() => r({ reply: ['Still working on it.'] }), TIMEOUT_MS).unref());
      const out = await Promise.race([work, late]);
      if (out.confirm) confirmId = out.confirm.id;
      if (!out.reply.length && !out.confirm) out.reply = [path === '/confirm' ? 'Expired, say it again.' : 'Done. Check the PC.'];
      send(200, out);
    } catch (e) {
      console.error('[couch] watch error:', e instanceof Error ? e.name : 'unknown');
      if (!res.headersSent) send(500, { error: 'failed' });
    } finally {
      // Busy until the work itself ends, not when the watch stops waiting: a slow brain is still busy.
      if (work) void work.catch(() => undefined).finally(() => (inFlight = false));
      else inFlight = false;
    }
  };
}

/** Plain HTTP server, for tests and as the fallback when there is no certificate. */
export const createWatchServer = (d: WatchDeps): Server => createServer(handler(d));

/**
 * Self-signed certificate, made once with Windows' own PowerShell: browsers only allow the mic on HTTPS pages.
 * The watch shows a warning the first time; tap through it once.
 */
export async function watchCert(dir: string): Promise<WatchTls | null> {
  const file = join(dir, 'watch-cert.pfx');
  // shortcut: fixed passphrase; the file sits in the user's own profile folder. Upgrade if that folder is ever shared.
  const passphrase = 'couch-watch';
  if (!existsSync(file)) {
    const ps =
      `$c = New-SelfSignedCertificate -Subject 'CN=Couch watch' -DnsName 'localhost' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddYears(5) -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 2048; ` +
      `Export-PfxCertificate -Cert $c -FilePath '${file.replace(/'/g, "''")}' -Password (ConvertTo-SecureString '${passphrase}' -AsPlainText -Force) -CryptoAlgorithmOption AES256_SHA256 | Out-Null; ` +
      `Remove-Item ('Cert:\\CurrentUser\\My\\' + $c.Thumbprint)`; // the store copy is not needed: Couch reads the file
    await new Promise<void>((res) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 30_000, windowsHide: true }, () => res()));
  }
  try {
    return { pfx: readFileSync(file), passphrase };
  } catch {
    return null;
  }
}

/**
 * Plain HTTP on `port` always: watch browsers often refuse self-signed certs, and keyboard dictation works over HTTP.
 * HTTPS on `port + 1` when a certificate exists: only needed for the page's own Talk (mic) button.
 */
export function startWatch(d: WatchDeps, tls: WatchTls | null, port = 8787): Server[] {
  const h = handler(d); // one handler: both ports share the busy flag, rate limit and confirm id
  const out: [Server, string, number][] = [[createServer(h), 'http', port]];
  try {
    if (tls) out.push([createTlsServer(tls, h), 'https', port + 1]);
  } catch (e) {
    console.error('[couch] watch certificate unusable:', e instanceof Error ? e.name : 'unknown');
  }
  for (const [s, scheme, p] of out) {
    s.on('error', (e: NodeJS.ErrnoException) => console.error(`[couch] watch ${scheme} server:`, e.code ?? 'error'));
    s.listen(p, '0.0.0.0', () => console.log(`[couch] watch remote on ${scheme} port ${p}`));
  }
  return out.map(([s]) => s);
}
