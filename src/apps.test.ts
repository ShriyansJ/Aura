import { site } from './lib/site';
import { treemap } from './lib/treemap';
import { describe, expect, it } from 'vitest';
import { between, masonry } from './lib/masonry';
import { erase, fitted, scaled, shifted, touches, zoomed, type Item, type Stroke } from './lib/ink';
import { readTime, reminderAt, timed, upcoming } from './lib/plan';
import { bytes } from './lib/time';

describe('canvas', () => {
  const line: Stroke = { t: 'stroke', id: 'a', tool: 'pen', color: '', size: 4, pts: [0, 0, -1, 100, 0, -1] };
  const rect: Item = { t: 'shape', id: 'r', kind: 'rect', color: '', size: 2, x: 0, y: 0, x2: 50, y2: 50 };
  let n = 0;
  const id = () => `n${n++}`;
  it('the eraser cuts a stroke in two and leaves the rest', () => {
    const out = erase([line, rect], 50, -20, 50, 10, 5, id) as Stroke[];
    const pieces = out.filter((i) => i.t === 'stroke');
    expect(pieces).toHaveLength(2);
    expect(Math.max(...pieces[0].pts.filter((_, i) => i % 3 === 0))).toBeLessThan(45);
    expect(Math.min(...pieces[1].pts.filter((_, i) => i % 3 === 0))).toBeGreaterThan(55);
    expect(new Set(pieces.map((p) => p.id)).size).toBe(2);
  });
  it('missing everything changes nothing', () => {
    const list = [line, rect];
    expect(erase(list, 300, 300, 310, 300, 5, id)).toBe(list);
    // Inside a rectangle but not on its edge.
    expect(erase([rect], 24, 24, 26, 26, 3, id)).toEqual([rect]);
    expect(erase([rect], 0, 24, 1, 24, 3, id)).toEqual([]);
  });
  it('moving and scaling keep proportions', () => {
    expect(shifted(rect, 5, -5)).toMatchObject({ x: 5, y: -5, x2: 55, y2: 45 });
    expect(scaled(rect, 0, 0, 2)).toMatchObject({ x2: 100, y2: 100, size: 4 });
    expect(touches(shifted(line, 0, 50), 50, 50, 1)).toBe(true);
  });
  it('zooming keeps the point under the pointer still', () => {
    const v = { x: 10, y: 20, k: 1 };
    const z = zoomed(v, 300, 200, 2);
    expect([z.x + 300 / z.k, z.y + 200 / z.k]).toEqual([310, 220]);
    const f = fitted([rect], 500, 300);
    expect((25 - f.x) * f.k).toBeCloseTo(250);
  });
});

describe('boards', () => {
  it('fills the shortest column and never overlaps', () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ w: 100, h: 60 + ((i * 37) % 200), extra: i % 4 ? 0 : 40 }));
    const { spots, height } = masonry(items, 700, 200, 10);
    expect(new Set(spots.map((s) => s.x)).size).toBe(3);
    for (const a of spots) for (const b of spots) if (a !== b) expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h - 0.01 && a.y + a.h > b.y + 0.01).toBe(false);
    expect(height).toBeCloseTo(Math.max(...spots.map((s) => s.y + s.h)));
    expect(masonry([], 700, 200, 10).height).toBe(0);
  });
  it('finds a place between neighbours', () => {
    expect([between(1, 2), between(undefined, 3), between(3, undefined)]).toEqual([1.5, 2, 4]);
  });
});

describe('planner', () => {
  const now = new Date(2027, 0, 5, 14, 30, 20);
  const read = (s: string) => {
    const r = readTime(s, now);
    return r && [r.text, r.when.toLocaleString('sv').slice(0, 16)];
  };
  it('reads times people type', () => {
    expect(read('tea in 5 min')).toEqual(['tea', '2027-01-05 14:36']);
    expect(read('call mum at 18:30')).toEqual(['call mum', '2027-01-05 18:30']);
    expect(read('call mum 9:15')).toEqual(['call mum', '2027-01-06 09:15']);
    expect(read('bins tomorrow 7:15 pm')).toEqual(['bins', '2027-01-06 19:15']);
    expect(read('buy 3 eggs')).toBeNull();
    expect(read('version 12:75')).toBeNull();
  });
  it('works out when to remind', () => {
    const p = timed({ day: '2027-01-05', text: 'x', color: 0, start: '15:00', remind: 10 });
    expect(p.remindAt).toBe(new Date(2027, 0, 5, 14, 50).getTime());
    expect(timed({ ...p, remind: null }).remindAt).toBeNull();
    const r = { ...reminderAt('y', new Date(2027, 0, 6, 8, 5)), id: '1' };
    expect([r.day, r.start]).toEqual(['2027-01-06', '08:05']);
    expect(upcoming([r, { ...r, id: '2', shown: r.remindAt }], now.getTime()).map((x) => x.id)).toEqual(['1']);
  });
});

it('sizes read naturally', () => expect([bytes(0), bytes(999), bytes(1500), bytes(25_000_000), bytes(3.2e12)]).toEqual(['0 B', '999 B', '1.5 KB', '25 MB', '3.2 TB']));

describe('storage map', () => {
  const sizes = [60, 25, 9, 4, 2].map((size, id) => ({ id, size }));
  const cells = treemap(sizes, 400, 300);
  it('gives every folder its share of the area, without gaps', () => {
    for (const c of cells) expect((c.w * c.h) / 120000).toBeCloseTo(c.item.size / 100, 5);
    expect(cells).toHaveLength(5);
  });
  it('stays inside and never overlaps', () => {
    for (const a of cells) {
      expect(a.x + a.w).toBeLessThanOrEqual(400.001);
      expect(a.y + a.h).toBeLessThanOrEqual(300.001);
      for (const b of cells) if (a !== b) expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.001 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.001).toBe(false);
    }
  });
  it('copes with nothing', () => expect(treemap([{ size: 0 }], 10, 10)).toEqual([]));
});

describe('sites to block', () => {
  it('takes the host out of whatever is pasted', () => {
    expect(site('https://www.YouTube.com/watch?v=1')).toBe('youtube.com');
    expect(site(' old.reddit.com ')).toBe('old.reddit.com');
    expect(site('bücher.de')).toBe('xn--bcher-kva.de');
  });
  it('refuses what is not a site', () => {
    for (const bad of ['', 'youtube', 'localhost:80', '10.0.0.1', 'a b.com']) expect(site(bad)).toBeNull();
  });
});
