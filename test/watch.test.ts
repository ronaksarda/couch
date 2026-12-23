import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createWatchServer, lanAddress, lanOnly, tokenOk, type WatchDeps, type WatchReply } from '../electron/watch';

const TOKEN = 'test-token-0123456789';

function serve(over: Partial<WatchDeps> = {}) {
  const s = createWatchServer({ token: TOKEN, html: '<p>watch</p>', busy: () => false, run: async () => ({ reply: ['ok'] }), hear: async (a, m) => ({ heard: `${a.length} ${m}`, reply: ['ok'] }), confirm: async () => ({ reply: ['yes'] }), showPin: () => undefined, ...over });
  return new Promise<{ url: string; close: () => void }>((r) =>
    s.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() })),
  );
}

let close = () => undefined as void;
afterEach(() => close());

const post = (url: string, body: string, token = TOKEN) =>
  fetch(`${url}/cmd`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body });

describe('watch remote', () => {
  it('checks the token', () => {
    expect(tokenOk(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(tokenOk(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenOk(TOKEN, TOKEN)).toBe(false);
    expect(tokenOk(undefined, TOKEN)).toBe(false);
  });

  it('accepts only loopback and private addresses', () => {
    for (const ip of ['127.0.0.1', '::1', '192.168.1.20', '10.0.0.5', '::ffff:192.168.1.20']) expect(lanOnly(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '::ffff:8.8.8.8', '169.254.1.1', '100.64.0.1', undefined]) expect(lanOnly(ip), String(ip)).toBe(false);
  });

  it('serves the page, runs a command, rejects a wrong token', async () => {
    const s = await serve();
    close = s.close;
    expect(await (await fetch(s.url)).text()).toBe('<p>watch</p>');
    const ok = await post(s.url, JSON.stringify({ text: 'open youtube' }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ reply: ['ok'] });
    expect((await post(s.url, JSON.stringify({ text: 'x' }), 'wrong-token-0123456789')).status).toBe(401);
  });

  it('rejects a body over 2 KB and text over 300 characters', async () => {
    const s = await serve();
    close = s.close;
    expect((await post(s.url, JSON.stringify({ text: 'a'.repeat(3000) }))).status).toBe(413);
    expect((await post(s.url, JSON.stringify({ text: 'a'.repeat(301) }))).status).toBe(400);
  });

  it('takes recorded audio: audio types only, 1 MB cap', async () => {
    const s = await serve();
    close = s.close;
    const audio = (body: BodyInit, type: string) => fetch(`${s.url}/audio`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': type }, body });
    expect(await (await audio(new Uint8Array(500), 'audio/webm;codecs=opus')).json()).toEqual({ heard: '500 audio/webm;codecs=opus', reply: ['ok'] });
    expect((await audio(new Uint8Array(500), 'text/plain')).status).toBe(415);
    expect((await audio(new Uint8Array(1_000_001), 'audio/webm')).status).toBe(413);
  });

  it('returns 429 while a request is in flight or the PC is busy', async () => {
    let finish = (_: WatchReply) => undefined as void;
    const s = await serve({ run: () => new Promise((r) => (finish = r)) });
    close = s.close;
    const first = post(s.url, JSON.stringify({ text: 'slow' }));
    await new Promise((r) => setTimeout(r, 50));
    expect((await post(s.url, JSON.stringify({ text: 'again' }))).status).toBe(429);
    finish({ reply: ['done'] });
    expect((await first).status).toBe(200);

    const b = await serve({ busy: () => true });
    close = () => (s.close(), b.close());
    expect((await post(b.url, JSON.stringify({ text: 'hi' }))).status).toBe(429);
  });

  it('someone asking for codes all the time cannot block a paired watch, and other web pages are refused', async () => {
    let codes = 0;
    const s = await serve({ showPin: () => void codes++ });
    close = s.close;
    const ask = (headers = {}) => fetch(`${s.url}/pin`, { method: 'POST', headers }).then((r) => r.status);
    expect(await ask({ Origin: 'https://evil.example' })).toBe(403);
    expect(await ask({ Origin: s.url })).toBe(200);
    for (let i = 0; i < 12; i++) await ask();
    expect(codes).toBe(10);
    for (let i = 0; i < 30; i++) expect((await post(s.url, JSON.stringify({ text: 'next tab' }))).status).toBe(200);
    expect((await post(s.url, JSON.stringify({ text: 'next tab' }))).status).toBe(429);
  });

  it('pairs with a 4-digit code shown on the laptop: single use, then the token', async () => {
    let shown = '';
    const s = await serve({ showPin: (p) => (shown = p) });
    close = s.close;
    const pair = (pin: string) => fetch(`${s.url}/pair`, { method: 'POST', body: JSON.stringify({ pin }) });
    expect((await pair('0000')).status).toBe(401); // no code shown yet
    expect((await fetch(`${s.url}/pin`, { method: 'POST' })).status).toBe(200);
    expect(shown).toMatch(/^\d{4}$/);
    const wrong = shown === '0000' ? '0001' : '0000';
    expect((await pair(wrong)).status).toBe(401);
    expect((await pair(shown)).status).toBe(401); // a wrong guess burns the code
    await fetch(`${s.url}/pin`, { method: 'POST' });
    expect(await (await pair(shown)).json()).toEqual({ token: TOKEN });
    expect((await pair(shown)).status).toBe(401); // single use
  });

  it('only answers a confirm this watch was shown', async () => {
    const id = '0b6f0b4e-6f2a-4b8e-9d1a-3a4b5c6d7e8f';
    const s = await serve({ run: async () => ({ reply: ['Sure?'], confirm: { id, summary: 'Put the PC to sleep' } }) });
    close = s.close;
    const c = (cid: string) => fetch(`${s.url}/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ id: cid, yes: true }) });
    expect(await (await c(id)).json()).toEqual({ reply: ['Expired, say it again.'] });
    await post(s.url, JSON.stringify({ text: 'sleep the pc' }));
    expect(await (await c(id)).json()).toEqual({ reply: ['yes'] });
    expect(await (await c(id)).json()).toEqual({ reply: ['Expired, say it again.'] }); // single use
  });

  it('pushes real-time SSE events on /events to authenticated watches', async () => {
    const { pushWatchEvent } = await import('../electron/watch');
    const s = await serve();
    close = s.close;
    expect((await fetch(`${s.url}/events`)).status).toBe(401);
    const ac = new AbortController();
    const res = await fetch(`${s.url}/events?token=${encodeURIComponent(TOKEN)}`, { signal: ac.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    pushWatchEvent({ type: 'context', mode: 'code' });
    let chunk = '';
    while (!chunk.includes('"mode":"code"')) {
      const { value, done } = await reader.read();
      if (done) break;
      chunk += new TextDecoder().decode(value);
    }
    expect(chunk).toContain('"mode":"code"');
    ac.abort();
  });
});

it('gives the Wi-Fi address, not one of a virtual network', () => {
  const at = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as never;
  expect(lanAddress({ 'vEthernet (WSL)': at('172.20.0.1'), Ethernet: at('10.0.0.7'), 'Wi-Fi': at('192.168.1.20') })).toBe('192.168.1.20');
  expect(lanAddress({ 'Loopback': at('127.0.0.1', true) })).toBeNull();
});
