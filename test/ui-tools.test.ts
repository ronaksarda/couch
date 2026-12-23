import { describe, expect, it } from 'vitest';
import { normToDip, parseKeys } from '../electron/tools/ui-math';

describe('ui coordinate mapping', () => {
  const display = { bounds: { x: 1920, y: 0 }, size: { width: 1280, height: 720 } };

  it('maps 0-1000 [y, x] point to global DIPs on secondary display', () => {
    expect(normToDip({ y: 500, x: 500 }, display)).toEqual({ x: 2560, y: 360 });
    expect(normToDip({ y: 0, x: 0 }, display)).toEqual({ x: 1920, y: 0 });
    expect(normToDip({ y: 1000, x: 1000 }, display)).toEqual({ x: 3200, y: 720 });
  });

  it('maps [ymin, xmin, ymax, xmax] bounding box center to global DIPs and clamps', () => {
    expect(normToDip({ box: [200, 100, 400, 300] }, { bounds: { x: 0, y: 0 }, size: { width: 1000, height: 1000 } })).toEqual({ x: 200, y: 300 });
    expect(normToDip({ y: -50, x: 1500 }, { bounds: { x: 0, y: 0 }, size: { width: 1000, height: 1000 } })).toEqual({ x: 1000, y: 0 });
  });
});

describe('ui key parser', () => {
  it('parses valid shortcuts and keys', () => {
    expect(parseKeys('Ctrl+Tab')).toEqual({ mods: ['ctrl'], key: 'tab' });
    expect(parseKeys('ctrl + shift + tab')).toEqual({ mods: ['ctrl', 'shift'], key: 'tab' });
    expect(parseKeys('Alt+F4')).toEqual({ mods: ['alt'], key: 'f4' });
    expect(parseKeys('Enter')).toEqual({ mods: [], key: 'enter' });
    expect(parseKeys('Win+D')).toEqual({ mods: ['win'], key: 'd' });
  });

  it('rejects empty or unknown keys', () => {
    expect(() => parseKeys('')).toThrow();
    expect(() => parseKeys('Ctrl+NotAKey')).toThrow();
    expect(() => parseKeys('Ctrl+; rm -rf')).toThrow();
  });
});
