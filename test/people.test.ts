import { describe, expect, it, vi } from 'vitest';
import { mailOf, parsePeople } from '../electron/people';

vi.mock('electron', () => ({ shell: {} }));

describe('names he should get right', () => {
  const list = parsePeople('# help line, a@b.co\r\nSubramaniam, subramaniam@example.com\n\n  Presentia \nSam Lee sam@x.org\nSam Roy, roy@x.org\nsubramaniam\n');

  it('one per line, comments and doubles ignored', () => {
    expect(list).toEqual([{ name: 'Subramaniam', mail: 'subramaniam@example.com' }, { name: 'Presentia' }, { name: 'Sam Lee', mail: 'sam@x.org' }, { name: 'Sam Roy', mail: 'roy@x.org' }]);
  });

  it('finds the address, and never guesses between two people', () => {
    expect(mailOf('subramaniam', list)).toBe('subramaniam@example.com');
    expect(mailOf('sam lee', list)).toBe('sam@x.org');
    expect(mailOf('Sam', list)).toBeNull();
    expect(mailOf('Presentia', list)).toBeNull();
    expect(mailOf('new@site.com', list)).toBe('new@site.com');
    expect(mailOf('a@b.com, evil@x.com', list)).toBeNull();
  });

  it('a draft keeps every character of the text', async () => {
    const { draftUrl } = await import('../electron/tools/mail');
    const body = 'Hi Priya,\n\n1 + 1 = 2 & more? 100% #yes';
    const u = draftUrl({ to: 'a+b@x.org', subject: 'Résumé', body }, false);
    expect(u).not.toContain('+');
    expect(Object.fromEntries(new URL(u).searchParams)).toEqual({ view: 'cm', fs: '1', to: 'a+b@x.org', su: 'Résumé', body });
  });
});
