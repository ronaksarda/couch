// When did the user stop talking? Judged against their own voice, not a fixed loudness: a fan, music or a TV in the room
// never gets quiet, so waiting for silence would wait for ever.

export const END_MS = 1000; // this long clearly quieter than their voice = done
export const FIRST_MS = 3000; // this long without a word = nothing is coming
export const MAX_MS = 30_000;

/** Feed it the loudness (RMS) every tick. True = stop recording. */
export function hush(startMs: number) {
  const recent: number[] = []; // the last three seconds, to know how loud the room is
  let level = 0;
  let voice = 0; // how loud they speak; fades slowly, so one cough does not set the bar for good
  let last = startMs;
  let spoke = false;
  return (rms: number, now: number): boolean => {
    level = level ? level * 0.5 + rms * 0.5 : rms;
    recent.push(level);
    if (recent.length > 30) recent.shift();
    const room = Math.min(...recent);
    voice = Math.max(level, voice * 0.995);
    // Talking is well above the room, and near the loudness of their voice so far.
    if (level > 0.006 && level > room * 1.8 && level > room + (voice - room) * 0.35) (spoke = true), (last = now);
    return now - last > (spoke ? END_MS : FIRST_MS) || now - startMs > MAX_MS;
  };
}
