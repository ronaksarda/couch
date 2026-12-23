import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { grepInRoots, resolveCheckCmd } from '../electron/tools/dev';

describe('dev.grep', () => {
  const base = mkdtempSync(join(import.meta.dirname, 'tmp-dev-'));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const proj = join(base, 'myproj');
  const outside = join(base, 'outside');
  mkdirSync(join(proj, 'src'), { recursive: true });
  mkdirSync(join(proj, '.git'), { recursive: true });
  mkdirSync(join(proj, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(outside, { recursive: true });

  writeFileSync(join(proj, 'src', 'auth.ts'), 'export function handleLogin() {\n  return "ok";\n}\n');
  writeFileSync(join(proj, '.env'), 'SECRET_TOKEN=handleLogin\n');
  writeFileSync(join(proj, '.git', 'HEAD'), 'handleLogin\n');
  writeFileSync(join(proj, 'node_modules', 'pkg', 'index.js'), 'handleLogin\n');
  writeFileSync(join(outside, 'leak.ts'), 'handleLogin\n');
  symlinkSync(outside, join(proj, 'src', 'escape'), 'junction');

  it('finds code matches while skipping denylisted folders/files and outside junctions', async () => {
    const hits = await grepInRoots([proj], 'handleLogin');
    expect(hits.length).toBe(1);
    expect(hits[0].path).toBe(join(proj, 'src', 'auth.ts'));
    expect(hits[0].line).toBe(1);
  });

  it('filters by extension', async () => {
    const hits = await grepInRoots([proj], 'handleLogin', { extensions: ['py'] });
    expect(hits).toEqual([]);
  });
});

describe('dev.run allowlist', () => {
  it('maps only allowlisted read-only checks', () => {
    expect(resolveCheckCmd('git_status')).toEqual({ cmd: 'git', args: ['status', '--short'] });
    expect(resolveCheckCmd('npm_typecheck')).toEqual({ cmd: 'npm', args: ['run', 'typecheck'] });
    expect(() => resolveCheckCmd('rm_rf' as never)).toThrow();
  });
});
