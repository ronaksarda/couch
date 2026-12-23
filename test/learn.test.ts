import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { forgetLearned, goalKey, initLearn, learnedSummary, learnFrom, recall, recordRun } from '../electron/learn';

const dir = mkdtempSync(join(tmpdir(), 'stick-learn-'));
const file = join(dir, 'learned.json');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  forgetLearned();
  initLearn(dir);
});

describe('recipes', () => {
  it('remembers what worked and offers it for a similar request, also after a restart', () => {
    recordRun('message Sam on WhatsApp saying I am late', ['open WhatsApp', 'click "Sam"'], true);
    initLearn(dir);
    expect(recall('message Mom on WhatsApp: dinner?').recipe).toEqual(['open WhatsApp', 'click "Sam"']);
    expect(recall('what is the weather').recipe).toEqual([]);
  });

  it('never stores the message itself', () => {
    recordRun('text Sam on WhatsApp saying the code is 4411', ['open WhatsApp'], true);
    recordRun('tell the group: party at mine', [], false, 'no group');
    expect(readFileSync(file, 'utf8')).not.toMatch(/4411|party/);
    expect(goalKey('write a note in OneNote')).toBe('write a note in onenote');
  });

  it('drops a recipe that fails as often as it works, and takes the new way', () => {
    recordRun('mute the zoom call', ['click "Mute"'], true);
    recordRun('mute the zoom call', [], false, 'button moved');
    expect(recall('mute the zoom call')).toMatchObject({ recipe: [], failures: ['button moved'] });
    recordRun('mute the zoom call', ['press Alt+A'], true);
    expect(recall('mute the zoom call')).toMatchObject({ recipe: ['press Alt+A'], failures: [] });
  });
});

describe('corrections', () => {
  it('keeps general rules for every request', () => {
    expect(learnFrom('From now on, open links in Edge', null)).toEqual({ done: true });
    expect(learnFrom('always use my work account', null)).toEqual({ done: true });
    expect(recall('anything at all').lessons).toEqual(['From now on, open links in Edge', 'always use my work account']);
  });

  it('ties a correction to the last request, and still lets it run as a request', () => {
    expect(learnFrom('no, I meant Sam Lee', 'message Sam on WhatsApp')).toEqual({ done: false });
    expect(recall('message Sam on WhatsApp').lessons[0]).toContain('I meant Sam Lee');
    expect(recall('dim the screen').lessons).toEqual([]);
    expect(learnFrom("that's wrong", 'message Sam on WhatsApp')).toEqual({ done: true });
  });

  it('leaves ordinary talk alone', () => {
    for (const t of ['never mind', 'no problem', 'no thanks', 'no worries', 'open notepad', 'play never gonna give you up', 'note that down']) expect(learnFrom(t, 'open notepad'), t).toBeNull();
    expect(learnFrom('no, the other one', null)).toBeNull();
  });
});

it('survives a damaged file, shows what it knows, and forgets on request', () => {
  writeFileSync(file, '{"recipes": 5');
  initLearn(dir);
  expect(learnedSummary()).toContain('Nothing yet');
  recordRun('open my inbox', ['open Gmail'], true);
  expect(learnedSummary()).toContain('open my inbox: open Gmail');
  forgetLearned();
  expect(existsSync(file)).toBe(false);
  expect(recall('open my inbox').recipe).toEqual([]);
});

it('the text of a message never lands in the file', () => {
  for (const [said, kept] of [
    ["Text Mom on WhatsApp that I'll be late", 'text mom on whatsapp'],
    ['hey couch, text Sam the door code is 4417', 'text sam'],
    ['Mail Priya that the slides are late', 'mail priya'],
    ['send a message to Roy I quit', 'send a message to roy'],
    ['open calculator and work out 12 times 34', 'open calculator and work out 12 times 34'],
  ])
    expect(goalKey(said)).toBe(kept);
});
