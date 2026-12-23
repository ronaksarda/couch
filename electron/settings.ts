import { app } from 'electron';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { anyCloudKey } from './lanes';

const Schema = z.object({
  hotkey: z.string().min(1).max(64).default('Control+Alt+Space'),
  voice: z.boolean().default(true),
  muted: z.boolean().default(false), // he still listens and works, only without sound
  pauseListening: z.boolean().default(false),
  wakeWord: z.boolean().default(false), // listens for "hey couch" on this PC, all the time: only when the user turns it on
  watch: z.boolean().default(true), // only matters once a watch was connected
  reducedMotion: z.boolean().default(false),
  homeCorner: z
    .object({ corner: z.enum(['tl', 'tr', 'bl', 'br']), displayId: z.number().optional(), at: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional() })
    .default({ corner: 'br' }),
  // Default allowed roots; onboarding (later build) asks first. Network/removable drives are never added.
  roots: z.array(z.string()).default(() => (['documents', 'downloads', 'desktop'] as const).map((n) => app.getPath(n))),
  // GEMMA_PROVIDER in .env is the user's own choice of default; the tray can change it later.
  // No GEMMA_PROVIDER but a Gemini key: the user clearly means the cloud brain.
  brain: z.enum(['ollama', 'gemini']).default(() => ((process.env.GEMMA_PROVIDER || (anyCloudKey() ? 'gemini' : 'ollama')) === 'gemini' ? 'gemini' : 'ollama')),
  simHome: z.boolean().default(true),
  devicesPanel: z.boolean().default(true),
  onboarded: z.boolean().default(false),
  lanDiscovery: z.boolean().default(false), // "Look for real devices on my network": off until enabled
  sendFileNames: z.boolean().default(false), // cloud brain only
  sendFileContents: z.boolean().default(false), // cloud brain only
  /** Runs commands, deletes to the Recycle Bin, sends and clicks without asking first. Off until the user turns it on. */
  fullControl: z.boolean().default(false),
  speakFileNames: z.boolean().default(false),
  shortcuts: z.array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) })).max(5).default([]),
  caps: z
    .object({
      browserSessions: z.number().int().min(0).max(1000).default(30),
      serpSearches: z.number().int().min(0).max(1000).default(10), // free plan is a few hundred a month
    })
    .default({ browserSessions: 30, serpSearches: 10 }),
});

export type Settings = z.infer<typeof Schema>;
export type Corner = Settings['homeCorner']['corner'];

const file = () => join(app.getPath('userData'), 'settings.json');

export function loadSettings(): Settings {
  let raw: unknown = {};
  try {
    raw = JSON.parse(readFileSync(file(), 'utf8'));
  } catch {
    // missing or corrupt file: start from defaults
  }
  const parsed = Schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  // One damaged value must not reset the rest: drop only what does not fit.
  const good = Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([k, v]) => k in Schema.shape && Schema.shape[k as keyof typeof Schema.shape].safeParse(v).success);
  return Schema.parse(Object.fromEntries(good));
}

export function saveSettings(s: Settings): void {
  const tmp = file() + '.tmp';
  writeFileSync(tmp, JSON.stringify(Schema.parse(s), null, 2));
  renameSync(tmp, file()); // atomic replace so a crash never leaves half a file
}
