// Which cloud AI gets the next request. Every free key has small limits, so the load is shared and a limit is never run into on
// purpose: he counts what he sent, and picks the one with the most left. No Electron imports.

/** true = write a lot. 'edit' = change a few lines in a lot of text: the quick models do that well. */
export type Long = boolean | 'edit';
export type Via = 'gemini' | 'groq' | 'openrouter' | 'own';
export type Lane = { id: string; via: Via; model: string; eyes: boolean };

// Free plans, a little below what was published or measured in December 2026. Requests a minute and a day, tokens a minute.
const CAPS: Record<Via, { rpm: number; rpd: number; tpm: number }> = {
  gemini: { rpm: 12, rpd: 450, tpm: 200_000 }, // each model has its own
  groq: { rpm: 9, rpd: 95, tpm: 7500 },
  openrouter: { rpm: 18, rpd: 45, tpm: 1_000_000 }, // one budget for all free models together
  own: { rpm: 60, rpd: 100_000, tpm: 1_000_000 },
};
const QUICK = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-4-helium'];
const CODERS = ['gemini-4-helium', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash-lite'];
const EDITORS = ['gemini-3.5-flash-lite', 'gemini-4-helium', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];

const env = (k: string) => process.env[k]?.trim() ?? '';
export const KEYS: Record<Via, () => string> = {
  gemini: () => env('GEMINI_API_KEY'),
  groq: () => env('GROQ_API_KEY'),
  openrouter: () => env('OPENROUTER_API_KEY'),
  own: () => (env('BRAIN_URL') && env('BRAIN_MODEL') ? env('BRAIN_KEY') || 'none' : ''), // a local server needs no key
};
export const URLS: Record<Exclude<Via, 'gemini'>, () => string> = {
  groq: () => 'https://api.groq.com/openai/v1',
  openrouter: () => 'https://openrouter.ai/api/v1',
  own: () => env('BRAIN_URL').replace(/\/+$/, ''),
};
export const anyCloudKey = () => Object.values(KEYS).some((k) => k() !== '');

let sent: { budget: string; at: number; tokens: number }[] = []; // the last 24 hours
let shy = new Map<string, number>(); // had a bad moment: others first until then
let shut = new Map<string, number>(); // said "too many" or "wrong key": not before then
const busy = new Map<string, number>(); // answering right now

const budget = (l: Lane) => (l.via === 'openrouter' ? 'openrouter' : l.id);
export const forget = () => ((sent = []), (shy = new Map()), (shut = new Map()), busy.clear());
export const rest = (id: string, ms: number, hard = false) => void (hard ? shut : shy).set(id, Date.now() + ms);

/** Counts a request. Call the result when it is over. */
export function use(l: Lane, tokens: number, now = Date.now()): () => void {
  sent = sent.filter((s) => now - s.at < 86_400_000);
  sent.push({ budget: budget(l), at: now, tokens });
  busy.set(l.id, (busy.get(l.id) ?? 0) + 1);
  return () => void busy.set(l.id, Math.max(0, (busy.get(l.id) ?? 1) - 1));
}

/** Milliseconds until this one may be asked again. 0 = now. */
export function waitFor(l: Lane, tokens: number, now = Date.now()): number {
  const cap = CAPS[l.via];
  const mine = sent.filter((s) => s.budget === budget(l) && now - s.at < 86_400_000);
  const minute = mine.filter((s) => now - s.at < 60_000);
  let wait = Math.max(0, (shut.get(l.id) ?? 0) - now, (shut.get(budget(l)) ?? 0) - now);
  if (mine.length >= cap.rpd) wait = Math.max(wait, mine[mine.length - cap.rpd].at + 86_400_000 - now);
  if (minute.length >= cap.rpm) wait = Math.max(wait, minute[minute.length - cap.rpm].at + 60_000 - now);
  // One request that is bigger than the whole minute can only be tried alone.
  if (minute.length && minute.reduce((n, s) => n + s.tokens, tokens) > cap.tpm) wait = Math.max(wait, minute[0].at + 60_000 - now);
  return wait;
}

/** Everyone who can do this, best first: free now, in good health, then whoever has used the smallest part of its day. */
export function lanes(chosen: string, o: { long?: Long; images?: boolean; tokens?: number; other?: boolean } = {}, now = Date.now()): Lane[] {
  const { long = false, images = false, tokens = 0 } = o;
  const out: Lane[] = [];
  const add = (via: Via, model: string, eyes = false) => KEYS[via]() && !out.some((l) => l.id === `${via}/${model}`) && out.push({ id: `${via}/${model}`, via, model, eyes });
  // Someone who picked a Gemma gets that Gemma, not another Google model.
  const google = !chosen.startsWith('gemini-') ? [chosen] : long === 'edit' ? EDITORS : long ? [env('GEMINI_CODE_MODEL') || CODERS[0], ...CODERS, chosen] : [chosen, ...QUICK];
  for (const m of google) if (m) add('gemini', m, true);
  add('own', env('BRAIN_MODEL'));
  if (!long) add('groq', env('GROQ_MODEL') || 'openai/gpt-oss-120b'); // its minute is too small for a whole program
  add('openrouter', long ? 'z-ai/glm-5.3:free' : 'google/gemma-4-26b-a4b-it:free', !long);
  const can = out.filter((l) => l.eyes || !images);
  const day = (l: Lane) => sent.filter((s) => s.budget === budget(l) && now - s.at < 86_400_000).length / CAPS[l.via].rpd;
  // Within one provider the order above is the order of quality, so only its first free model counts for the sharing.
  const rank = new Map(can.map((l, i) => [l.id, [o.other ? (busy.get(l.id) ?? 0) : 0, waitFor(l, tokens, now), Math.max(0, (shy.get(l.id) ?? 0) - now), can.findIndex((x) => x.via === l.via) === i ? 0 : 1, day(l), i]]));
  return can.sort((a, b) => {
    const [x, y] = [rank.get(a.id)!, rank.get(b.id)!];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  });
}
