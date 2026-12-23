// Open and make folders without a brain round trip per click. Names only: the model has no field for a path.
import { app, shell } from 'electron';
import { mkdir, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ToolError, type Tool } from './rt';

const KNOWN = { desktop: 'desktop', documents: 'documents', downloads: 'downloads', pictures: 'pictures', photos: 'pictures', music: 'music', videos: 'videos', home: 'home' } as const;
export type Where = 'desktop' | 'documents' | 'downloads';

const tidy = (s: string) => s.toLowerCase().replace(/^(the|my) /, '').replace(/ (folder|directory)$/, '').trim();

/** A folder by name: the well-known ones, else the closest match in Desktop, Documents and Downloads, two levels deep. */
export async function findFolder(name: string): Promise<string | null> {
  const q = tidy(name);
  if (q in KNOWN) return app.getPath(KNOWN[q as keyof typeof KNOWN]);
  let level = (['desktop', 'documents', 'downloads'] as const).map((n) => app.getPath(n));
  let near: string | null = null;
  for (let depth = 0; depth < 2; depth++) {
    const next: string[] = [];
    for (const dir of level)
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (!e.isDirectory() || /^(node_modules|[.$])/.test(e.name)) continue;
        const n = e.name.toLowerCase();
        if (n === q) return join(dir, e.name);
        if (!near && n.includes(q)) near = join(dir, e.name);
        next.push(join(dir, e.name));
      }
    level = next.slice(0, 400);
  }
  return near;
}

export const folderTools: Record<string, Tool<any>> = {
  'folder.open': {
    async run(a: { name: string }) {
      const dir = await findFolder(a.name);
      if (!dir) throw new ToolError(`Can't find a folder called ${a.name}.`);
      if (await shell.openPath(dir)) throw new ToolError("Windows wouldn't open that folder.");
      return { say: `Opened ${basename(dir)}.` };
    },
  },
  'folder.create': {
    async run(a: { name: string; where: Where }) {
      const name = a.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim();
      if (!name || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) throw new ToolError("Windows won't take that name.");
      const dir = join(app.getPath(a.where), name);
      try {
        await mkdir(dir);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw new ToolError("Couldn't make that folder.");
        await shell.openPath(dir);
        return { say: `${name} is already there. Opened it.` };
      }
      await shell.openPath(dir);
      return { say: `Made ${name} in ${a.where}.` };
    },
  },
};
