// Code & dev helper: grep in allowed folders and run allowlisted read-only checks. No Electron imports.
import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { guardPath, isDenied } from '../policy';
import { ids, rt, ToolError, type Item, type Tool } from './rt';

export type CheckName = 'git_status' | 'git_diff' | 'git_log' | 'npm_test' | 'npm_typecheck';

const CHECKS: Record<CheckName, { cmd: string; args: string[] }> = {
  git_status: { cmd: 'git', args: ['status', '--short'] },
  git_diff: { cmd: 'git', args: ['diff', '--stat'] },
  git_log: { cmd: 'git', args: ['log', '-n', '5', '--oneline'] },
  npm_test: { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['test'] },
  npm_typecheck: { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'typecheck'] },
};

export function resolveCheckCmd(check: CheckName): { cmd: string; args: string[] } {
  const entry = CHECKS[check];
  if (!entry) throw new Error(`unknown-check:${check}`);
  return { cmd: entry.cmd === 'npm.cmd' ? 'npm' : entry.cmd, args: [...entry.args] };
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.turbo']);
const CODE_EXT = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'cs', 'cpp', 'c', 'h', 'json', 'md', 'html', 'css', 'yml', 'yaml']);

export interface GrepHit {
  path: string;
  line: number;
  snippet: string;
}

export async function grepInRoots(
  roots: string[],
  query: string,
  opts: { folderHint?: string | null; extensions?: string[] } = {},
): Promise<GrepHit[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const exts = new Set((opts.extensions ?? []).map((e) => e.toLowerCase().replace(/^\./, '')));
  const hint = opts.folderHint?.trim().toLowerCase() || '';
  const activeRoots = hint ? roots.filter((r) => r.toLowerCase().includes(hint)) : roots;
  const searchRoots = activeRoots.length ? activeRoots : roots;

  const hits: GrepHit[] = [];
  const maxHits = 15;
  const maxFiles = 600;
  let scanned = 0;

  async function walk(dir: string): Promise<void> {
    if (hits.length >= maxHits || scanned >= maxFiles) return;
    if (isDenied(dir)) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (hits.length >= maxHits || scanned >= maxFiles) return;
      if (ent.isSymbolicLink() || ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (isDenied(full)) continue;
      if (ent.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!ent.isFile()) continue;
      const ext = extname(ent.name).slice(1).toLowerCase();
      if (exts.size ? !exts.has(ext) : !CODE_EXT.has(ext)) continue;
      scanned++;
      const g = await guardPath(full, roots);
      if (!g.ok) continue;
      const st = await stat(g.real).catch(() => null);
      if (!st || st.size > 512_000) continue;
      const text = await readFile(g.real, 'utf8').catch(() => '');
      if (!text || text.includes('\0')) continue;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          hits.push({ path: g.real, line: i + 1, snippet: lines[i].trim().slice(0, 120) });
          if (hits.length >= maxHits) return;
        }
      }
    }
  }

  for (const r of searchRoots) await walk(r);
  return hits;
}

function pickFolder(roots: string[], hint?: string | null): string {
  if (!roots.length) throw new ToolError('No allowed folders configured.');
  if (hint) {
    const h = hint.toLowerCase();
    const match = roots.find((r) => r.toLowerCase().includes(h));
    if (match) return match;
  }
  return roots[0];
}

export const devTools: Record<string, Tool<any>> = {
  'dev.grep': {
    async run(a: { query: string; folderHint?: string | null; extensions?: string[] }) {
      const hits = await grepInRoots(rt.settings().roots, a.query, { folderHint: a.folderHint, extensions: a.extensions });
      if (!hits.length) throw new ToolError(`No matches for "${a.query}" in allowed folders.`);
      const items: Item[] = ids(
        hits.slice(0, 9).map((h) => ({
          kind: 'file' as const,
          title: `${basename(h.path)}:${h.line}`,
          detail: h.snippet,
          snippet: h.snippet,
          data: { path: h.path, name: basename(h.path) },
        })),
      );
      return { items, say: `${hits.length} code match${hits.length === 1 ? '' : 'es'} for ${a.query}.` };
    },
  },
  'dev.run': {
    async run(a: { check: CheckName; folderHint?: string | null }, ctx) {
      const spec = CHECKS[a.check];
      if (!spec) throw new ToolError(`Check "${a.check}" isn't allowed.`);
      const cwd = pickFolder(rt.settings().roots, a.folderHint);
      const out = await new Promise<{ code: number; text: string }>((res) => {
        // npm is a .cmd file on Windows, and Node refuses to start those without a shell. Fixed arguments only, so cmd is safe here.
        const [cmd, args] = spec.cmd === 'npm.cmd' ? ['cmd.exe', ['/d', '/c', 'npm', ...spec.args]] : [spec.cmd, spec.args];
        execFile(cmd as string, args as string[], { cwd, timeout: 30_000, windowsHide: true, maxBuffer: 512_000 }, (err, stdout, stderr) => {
          const combined = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
          const code = err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? Number((err as { code?: unknown }).code) : err ? 1 : 0;
          res({ code, text: combined || (code === 0 ? '(clean, no output)' : String(err?.message ?? 'failed')) });
        });
      });
      if (ctx.signal.aborted) throw new ToolError('Cancelled.');
      const trimmed = out.text.length > 1800 ? `${out.text.slice(0, 1800)}\n…` : out.text;
      return {
        card: { title: `${a.check} (${basename(cwd)})`, body: trimmed },
        say: out.code === 0 ? `${a.check.replace('_', ' ')} passed.` : `${a.check.replace('_', ' ')} failed — check the card.`,
      };
    },
  },
};
