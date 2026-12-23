// Pure UI coordinate mapping and key-combo parsing (no Electron imports so tests run in plain Node).

export type ModKey = 'ctrl' | 'alt' | 'shift' | 'win';

export const MOD_VK: Record<ModKey, number> = {
  ctrl: 0x11, // VK_CONTROL
  alt: 0x12, // VK_MENU
  shift: 0x10, // VK_SHIFT
  win: 0x5b, // VK_LWIN
};

export const KEY_VK: Record<string, number> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  escape: 0x1b,
  esc: 0x1b,
  space: 0x20,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  delete: 0x2e,
  del: 0x2e,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7a, f12: 0x7b,
};

for (let c = 65; c <= 90; c++) KEY_VK[String.fromCharCode(c).toLowerCase()] = c; // a-z
for (let c = 48; c <= 57; c++) KEY_VK[String.fromCharCode(c)] = c; // 0-9

type Box = { x: number; y: number; width: number; height: number };

/** Keep the prompt small on busy windows: the page itself first, then fields and tabs, then toolbar buttons. Order stays. */
export function trimEls<T extends { type: string; focused?: boolean; rect: Box }>(els: T[], max = 110): T[] {
  if (els.length <= max) return els;
  const area = (r: Box) => r.width * r.height;
  const doc = els.filter((e) => e.type === 'Document').sort((a, b) => area(b.rect) - area(a.rect))[0]?.rect;
  const inside = (r: Box) => !!doc && r.x + r.width / 2 >= doc.x && r.x + r.width / 2 <= doc.x + doc.width && r.y + r.height / 2 >= doc.y && r.y + r.height / 2 <= doc.y + doc.height;
  const rank = (e: T) => (e.focused || e.type === 'Document' ? 0 : e.type === 'Edit' || e.type === 'ComboBox' ? 1 : inside(e.rect) ? 2 : e.type === 'TabItem' ? 3 : 4);
  const keep = new Set(els.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).slice(0, max).map((x) => x.e));
  return els.filter((e) => keep.has(e));
}

const clamp1000 = (n: number) => Math.min(1000, Math.max(0, n));

/** Map normalized 0..1000 [y, x] or [ymin, xmin, ymax, xmax] to global Electron DIPs. */
export function normToDip(
  target: { y: number; x: number } | { box: [number, number, number, number] },
  display: { bounds: { x: number; y: number }; size: { width: number; height: number } },
): { x: number; y: number } {
  const [y, x] = 'box' in target
    ? [(target.box[0] + target.box[2]) / 2, (target.box[1] + target.box[3]) / 2]
    : [target.y, target.x];
  return {
    x: Math.round(display.bounds.x + (clamp1000(x) / 1000) * display.size.width),
    y: Math.round(display.bounds.y + (clamp1000(y) / 1000) * display.size.height),
  };
}

/** Parse and validate a shortcut like "Ctrl+Shift+Tab" or "Enter". */
export function parseKeys(spec: string): { mods: ModKey[]; key: string } {
  const parts = spec.split('+').map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) throw new Error('empty-key');
  const mods: ModKey[] = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const m = parts[i] === 'control' ? 'ctrl' : parts[i] === 'windows' || parts[i] === 'super' ? 'win' : parts[i];
    if (m !== 'ctrl' && m !== 'alt' && m !== 'shift' && m !== 'win') throw new Error(`bad-mod:${parts[i]}`);
    if (!mods.includes(m)) mods.push(m);
  }
  const rawKey = parts[parts.length - 1];
  const key = rawKey === 'esc' ? 'escape' : rawKey === 'del' ? 'delete' : rawKey;
  if (!(key in KEY_VK)) throw new Error(`bad-key:${rawKey}`);
  return { mods, key };
}
