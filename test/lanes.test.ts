// Sharing the work between AI services, and never running into a limit on purpose.
import { beforeEach, expect, it, vi } from 'vitest';
import { complete, overtake, setProvider } from '../electron/gemma';
import { forget, lanes, rest, use, waitFor } from '../electron/lanes';

const LITE = 'gemini-3.1-flash-lite';
let hits: string[] = [];
type Fake = (url: string, body: any, signal: AbortSignal) => Response | Promise<Response>;
/** Pretend servers. Each returns its own name. */
const serve = (by: Partial<Record<'google' | 'groq' | 'openrouter' | 'mine', Fake>> = {}) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const who = url.includes('googleapis') ? 'google' : url.includes('groq') ? 'groq' : url.includes('openrouter') ? 'openrouter' : 'mine';
    hits.push(who);
    const own = by[who];
    if (own) return own(url, JSON.parse(String(init.body)), init.signal!);
    return new Response(JSON.stringify(who === 'google' ? { candidates: [{ content: { parts: [{ text: who }] } }] } : { choices: [{ message: { content: `<think>hm</think>${who}` } }] }));
  }));

beforeEach(() => {
  hits = [];
  forget();
  setProvider('gemini');
  for (const k of ['GROQ_API_KEY', 'OPENROUTER_API_KEY', 'BRAIN_URL', 'BRAIN_KEY', 'BRAIN_MODEL', 'GEMINI_CODE_MODEL', 'GROQ_MODEL']) vi.stubEnv(k, '');
  vi.stubEnv('GEMINI_API_KEY', 'g');
  vi.stubEnv('GEMINI_MODEL', LITE);
});

it('with only a Gemini key nothing changes, and a Gemma choice stays Gemma', () => {
  expect(lanes(LITE)[0].model).toBe(LITE);
  expect(lanes('gemma-4-31b-it').map((l) => l.model)).toEqual(['gemma-4-31b-it']);
  rest(`gemini/${LITE}`, 60_000);
  expect(lanes(LITE)[0].model).toBe('gemini-3.5-flash-lite');
  expect(lanes(LITE, {}, Date.now() + 61_000)[0].model).toBe(LITE);
});

it('shares the day between the keys, by how much each allows', async () => {
  vi.stubEnv('GROQ_API_KEY', 'q');
  vi.stubEnv('OPENROUTER_API_KEY', 'o');
  const seen: Record<string, number> = {};
  for (let i = 0; i < 120; i++) {
    const now = Date.now() + i * 20_000;
    const l = lanes(LITE, { tokens: 2000 }, now)[0];
    use(l, 2000, now)();
    seen[l.via] = (seen[l.via] ?? 0) + 1;
  }
  expect(seen.gemini).toBeGreaterThan(80); // the biggest free plan does the most
  expect(seen.groq).toBeGreaterThan(10);
  expect(seen.openrouter).toBeGreaterThan(5);
});

it('stops before a limit instead of running into it', () => {
  const now = Date.now();
  const g = lanes(LITE)[0];
  for (let i = 0; i < 12; i++) use(g, 100, now)();
  expect(waitFor(g, 100, now)).toBe(60_000);
  expect(lanes(LITE, {}, now)[0].model).toBe('gemini-3.5-flash-lite');
  expect(waitFor(g, 100, now + 60_001)).toBe(0);
});

it('no program writing on Groq, no pictures for those who cannot see', () => {
  vi.stubEnv('GROQ_API_KEY', 'q');
  vi.stubEnv('OPENROUTER_API_KEY', 'o');
  expect(lanes(LITE, { long: true }).map((l) => l.via)).not.toContain('groq');
  expect(lanes(LITE, { images: true }).map((l) => l.via)).toEqual(expect.arrayContaining(['gemini', 'openrouter']));
  expect(lanes(LITE, { images: true }).map((l) => l.via)).not.toContain('groq');
});

it('works without any Gemini key', async () => {
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('GROQ_API_KEY', 'q');
  serve();
  expect(await complete('s', 'u', { json: 'json' })).toBe('groq');
  vi.stubEnv('GROQ_API_KEY', '');
  await expect(complete('s', 'u')).rejects.toMatchObject({ problem: 'no-key' });
});

it('full, broken or refused: the next one answers', async () => {
  vi.stubEnv('GROQ_API_KEY', 'q');
  serve({ google: () => new Response('{"error":{"details":[{"quotaId":"PerDay"}]}}', { status: 429 }) });
  expect(await complete('s', 'u')).toBe('groq');
  const asked = hits.length;
  expect(await complete('s', 'u')).toBe('groq'); // Google is left alone now
  expect(hits.slice(asked)).toEqual(['groq']);
  forget();
  serve({ google: () => new Response('no', { status: 403 }) });
  expect(await complete('s', 'u')).toBe('groq');
});

it('an own server gets the OpenAI format', async () => {
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('BRAIN_URL', 'http://localhost:1234/v1/');
  vi.stubEnv('BRAIN_MODEL', 'my-model');
  let got: any;
  serve({ mine: (url, body) => ((got = { url, body }), new Response(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }] }))) });
  expect(await complete('rules', 'question', { json: 'json' })).toBe('{"a":1}');
  expect(got.url).toBe('http://localhost:1234/v1/chat/completions');
  expect(got.body).toMatchObject({ model: 'my-model', messages: [{ role: 'system', content: 'rules' }, { role: 'user', content: 'question' }], response_format: { type: 'json_object' } });
});

it('one that hangs is overtaken by another service', async () => {
  vi.stubEnv('GROQ_API_KEY', 'q');
  serve({ google: (_u, _b, signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped')))) });
  const t = Date.now();
  expect(await overtake((alt) => complete('s', 'u', { alt }), 50)).toBe('groq');
  expect(Date.now() - t).toBeLessThan(2000);
});
