import { describe, expect, it } from 'vitest';
import { hush } from '../src/hush';

/** Loudness every 100 ms. Talking goes up and down with the syllables. Returns the second he stopped listening. */
function stopsAt(room: () => number, talks: [from: number, to: number][], loud = 0.08): number {
  const h = hush(0);
  for (let ms = 100; ; ms += 100) {
    const on = talks.some(([a, b]) => ms >= a * 1000 && ms < b * 1000);
    const v = on ? loud * (0.6 + 0.4 * Math.sin(ms / 130)) : 0;
    if (h(Math.hypot(room(), v), ms)) return ms / 1000;
  }
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

describe('stops listening when the user stops talking', () => {
  const rooms: Record<string, () => number> = {
    'silent room': () => 0.001,
    'loud fan': () => 0.03 + rnd() * 0.006,
    'music or TV in the background': () => 0.012 + rnd() * 0.022,
  };
  for (const [name, room] of Object.entries(rooms)) {
    it(name, () => {
      const end = stopsAt(room, [[0.5, 3]]);
      expect(end).toBeGreaterThanOrEqual(3.5);
      expect(end).toBeLessThan(5.5);
      expect(stopsAt(room, [])).toBeLessThan(8); // nobody says anything
    });
  }
  it('a short pause to think does not cut the sentence, a quiet voice counts, talking at once works', () => {
    expect(stopsAt(() => 0.002, [[0.5, 2], [2.7, 4]])).toBeGreaterThan(4.5);
    expect(stopsAt(() => 0.002, [[0.5, 3]], 0.015)).toBeGreaterThan(3.5);
    const now = stopsAt(() => 0.004, [[0, 2.5]]);
    expect(now).toBeGreaterThan(3);
    expect(now).toBeLessThan(4.5);
  });
});
