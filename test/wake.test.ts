import { expect, it } from 'vitest';
import { afterWake } from '../electron/wake';

it('"hey couch" and what follows; everything else is not for him', () => {
  expect(afterWake('Hey couch, open WhatsApp and text Sam.')).toBe('open WhatsApp and text Sam.');
  expect(afterWake('Hey, Couch. What is the weather?')).toBe('What is the weather?');
  expect(afterWake('Hey coach open Spotify')).toBe('open Spotify'); // how speech services often write it
  expect(afterWake('Hey couch!')).toBe('');
  for (const t of ['So I told him to sit on the couch', 'the couch is broken', 'Hey mate, open WhatsApp', 'okay so the couch is here', '']) expect(afterWake(t), t).toBeNull();
});
