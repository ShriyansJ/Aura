import { describe, expect, it } from 'vitest';
import { beside, groundAt, route, type Ground } from './lib/route';

const g: Ground = { floor: 1000, dock: { from: 600, to: 1200, y: 940 } };
const way = (a: [number, number], b: [number, number], on = g) => route({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, on, 40).map((l) => `${l.hop ? 'hop' : 'walk'} ${l.x},${l.y}`);

describe('the cat finds its way', () => {
  it('walks when nothing is in between', () => {
    expect(way([700, 940], [1000, 940])).toEqual(['walk 1000,940']);
    expect(way([300, 1000], [100, 1000])).toEqual(['walk 100,1000']);
    expect(way([300, 1000], [300, 1000])).toEqual([]);
  });
  it('hops off the dock and back on', () => {
    expect(way([900, 940], [1500, 1000])).toEqual(['walk 1160,940', 'hop 1240,1000', 'walk 1500,1000']);
    expect(way([1500, 1000], [900, 940])).toEqual(['walk 1240,1000', 'hop 1160,940', 'walk 900,940']);
  });
  it('crosses the whole dock', () => {
    expect(way([100, 1000], [1700, 1000])).toEqual(['walk 560,1000', 'hop 640,940', 'walk 1160,940', 'hop 1240,1000', 'walk 1700,1000']);
  });
  it('does not overshoot what is just past an edge', () => {
    expect(way([1190, 940], [1215, 1000])).toEqual(['hop 1215,1000']);
  });
  it('comes down first when it hangs in the air, and can go back up', () => {
    expect(way([300, 400], [100, 1000])).toEqual(['hop 260,1000', 'walk 100,1000']);
    expect(way([100, 1000], [300, 400])).toEqual(['walk 300,1000', 'hop 300,400']);
  });
  it('needs no dock', () => {
    expect(way([900, 940], [1500, 1000], { floor: 1000, dock: null })).toEqual(['hop 940,1000', 'walk 1500,1000']);
  });
  it('ends where it was asked to, from anywhere to anywhere', () => {
    for (let a = 50; a < 1900; a += 37) for (let b = 50; b < 1900; b += 41) {
      const legs = route({ x: a, y: groundAt(g, a) }, { x: b, y: groundAt(g, b) }, g, 40);
      const end = legs.at(-1) ?? { x: a, y: groundAt(g, a) };
      expect(Math.abs(end.x - b) + Math.abs(end.y - groundAt(g, b))).toBeLessThanOrEqual(2);
      // It never walks through the air or through the dock.
      let p = { x: a, y: groundAt(g, a) };
      for (const l of legs) { if (!l.hop) expect(l.y).toBe(p.y); p = l; }
    }
  });
});

describe('where it stands to eat', () => {
  it('is the side it comes from', () => {
    expect(beside({ left: 300, y: 1000 }, 100, g, 3, 130, 1790)).toEqual({ x: 294, flip: false });
    expect(beside({ left: 300, y: 1000 }, 900, g, 3, 130, 1790)).toEqual({ x: 351, flip: true });
  });
  it('is the other side at the edge of the screen and of the dock', () => {
    expect(beside({ left: 100, y: 1000 }, 50, g, 3, 130, 1790).flip).toBe(true);
    expect(beside({ left: 602, y: 940 }, 100, g, 3, 130, 1790)).toEqual({ x: 653, flip: true });
  });
});
