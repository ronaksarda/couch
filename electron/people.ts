// Names he should get right: one per line in people.txt, with an email address if the user likes. Edited in Notepad.
// The speech service gets them as hints, the brain as "who the user may mean". No Electron imports.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Person = { name: string; mail?: string };
const HEAD = `# Names Stick should get right: people, places, projects. One per line.
# Add an email address after a comma and he can fill it in for you. Example:
# Subramaniam, subramaniam@example.com
# Lines that start with # are ignored. Save the file, that is all.
`;
let file = '';
export const initPeople = (dir: string) => void (file = join(dir, 'people.txt'));

export function parsePeople(text: string): Person[] {
  const out: Person[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const mail = /[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/.exec(line)?.[0];
    const name = line.replace(mail ?? '', '').replace(/[,;<>]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 5).join(' ').slice(0, 49);
    if (name && !out.some((p) => p.name.toLowerCase() === name.toLowerCase())) out.push(mail ? { name, mail } : { name });
  }
  return out.slice(0, 100);
}

export function people(): Person[] {
  try {
    return parsePeople(readFileSync(file, 'utf8')); // read each time: an edit counts at once
  } catch {
    return [];
  }
}

/** The file, made on first use. */
export function peopleFile(): string {
  if (!existsSync(file)) writeFileSync(file, HEAD);
  return file;
}
export const forgetPeople = () => void (file && rmSync(file, { force: true }));

/** "to" as people say it: an address, or a name on the list. */
export function mailOf(to: string, list = people()): string | null {
  const said = to.trim().toLowerCase();
  if (/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/.test(said)) return to.trim();
  const hits = list.filter((p) => p.mail && (p.name.toLowerCase() === said || p.name.toLowerCase().split(' ').includes(said)));
  return hits.length === 1 ? hits[0].mail! : null;
}
