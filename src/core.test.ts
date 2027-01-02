import { describe, expect, it } from 'vitest';
import companions from '../shared/companions.json';
import defaults from '../shared/defaults.json';
import { adapt, arrange, overlaps, settle, stretch } from './lib/layout';
import { lineAt, parseLrc } from './lib/lrc';
import { clock, daysBetween, duration, moonLight, moonName, moonPhase, nextPhase } from './lib/time';
import { conversations } from './lib/messages';
import { contrast, followsPaper, FRAME, hex, hold, LIGHTEST, materials, resolve, themes, type Paper } from './theme/theme';

const look = (theme: string, kind: any = null) => resolve({ theme, appearance: defaults.appearance, material: { ...defaults.material, kind } } as any);

describe('themes', () => {
  it('every theme is readable in every material', () => {
    for (const t of themes)
      for (const kind of Object.keys(materials)) {
        const l = look(t.id, kind);
        expect(contrast(hex(l.text), hex(l.tint)), `${t.id} ${kind} text`).toBeGreaterThanOrEqual(7);
        expect(contrast(hex(l.accent), hex(l.tint)), `${t.id} ${kind} accent`).toBeGreaterThanOrEqual(3);
        expect(contrast(hex(l.onAccent), hex(l.accent)), `${t.id} ${kind} on accent`).toBeGreaterThanOrEqual(4);
      }
  });
  it('there are 18 distinct themes, each with its own companion and wallpaper', () => {
    expect(themes).toHaveLength(18);
    expect(new Set(themes.map((t) => t.wallpaper)).size).toBe(18);
    expect(new Set(themes.map((t) => t.accent + t.tint)).size).toBe(18);
    for (const t of themes) expect(companions.characters.map((c) => c.id)).toContain(t.companion);
    expect(companions.characters).toHaveLength(15);
  });
  it('ignores an invalid accent', () => {
    const l = resolve({ theme: 'violet-hour', appearance: { ...defaults.appearance, accent: 'red;' }, material: defaults.material } as any);
    expect(l.accent).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('layout', () => {
  const s = (x: number, y: number, w = 200, h = 100) => ({ x, y, w, h, rw: 1920, rh: 1080 });
  it('keeps edge distance on a new resolution', () => {
    expect(adapt(s(1700, 20), 2560, 1440)).toMatchObject({ x: 2340, y: 20 });
    expect(adapt(s(20, 960), 1280, 720)).toMatchObject({ x: 20, y: 600 });
  });
  it('never leaves the screen', () => {
    const b = adapt(s(900, 500, 800, 900), 640, 480);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.w).toBeLessThanOrEqual(640);
    expect(b.y + b.h).toBeLessThanOrEqual(480);
  });
  it('moves a dropped widget to the nearest free spot', () => {
    const o = { x: 100, y: 100, w: 200, h: 200 };
    const r = settle({ x: 250, y: 150, w: 100, h: 100 }, [o], 1000, 1000);
    expect(overlaps(r, o)).toBe(false);
    expect(r).toMatchObject({ x: 310, y: 150 });
  });
  it('makes a widget taller only where there is room', () => {
    const b = { x: 20, y: 180, w: 330, h: 172 };
    const near = { x: 20, y: 364, w: 330, h: 200 };
    expect(stretch(b, 212, [{ x: 20, y: 20, w: 330, h: 150 }], 1000)).toEqual({ ...b, h: 212 });
    expect(stretch(b, 212, [near], 1000)).toBeNull();
    expect(stretch(b, 212, [], 380)).toBeNull();
  });
  it('arranges a 1080p layout on a small screen without overlaps', () => {
    const r = arrange([s(20, 20), s(20, 130), s(1700, 20), s(1700, 130), s(860, 500)], 1024, 640, false);
    r.forEach((a, i) => r.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
  });
});

describe('time', () => {
  it('formats', () => {
    expect(duration(93000)).toBe('1:33');
    expect(duration(3_661_000)).toBe('1:01:01');
    expect(clock(new Date(2026, 0, 1, 0, 5), false)).toMatchObject({ h: '12', m: '05', suffix: 'AM' });
  });
  it('counts calendar days across a clock change', () => {
    expect(daysBetween(new Date(2026, 2, 28, 23), new Date(2026, 2, 30, 1))).toBe(2);
  });
  it('matches known moon phases', () => {
    expect(moonLight(moonPhase(new Date(Date.UTC(2025, 2, 14, 7))))).toBeGreaterThan(0.99); // Full, and a lunar eclipse.
    expect(moonLight(moonPhase(new Date(Date.UTC(2024, 3, 8, 18))))).toBeLessThan(0.01); // New, and a solar eclipse.
    expect(moonName(0.5)).toBe('Full Moon');
    expect(moonName(0.62)).toBe('Waning Gibbous');
    expect(moonName(0.99)).toBe('New Moon');
    expect(moonPhase(nextPhase(new Date(), 0.5))).toBeCloseTo(0.5, 3);
  });
});

describe('lyrics', () => {
  it('reads times, repeats, offsets and blank lines', () => {
    const l = parseLrc('[ti:Song]\n[00:10.50]one\n[00:05.00][01:00.00]two\n[00:12]\nnoise');
    expect(l).toEqual([{ at: 5000, text: 'two' }, { at: 10500, text: 'one' }, { at: 12000, text: '' }, { at: 60000, text: 'two' }]);
    expect(parseLrc('[offset:500]\n[00:02.00]<00:02.00>a <00:02.50>b')).toEqual([{ at: 1500, text: 'a b' }]);
  });
  it('finds the line being sung', () => {
    const l = parseLrc('[00:05.00]a\n[00:10.00]b');
    expect([0, 5000, 9999, 10000, 99999].map((t) => lineAt(l, t))).toEqual([-1, 0, 0, 1, 1]);
    expect(lineAt([], 5)).toBe(-1);
  });
});

describe('messages', () => {
  const n = (id: number, title: string, o = {}) => ({ id, app: 'wa', name: 'WhatsApp', title, body: `b${id}`, icon: null, message: true, at: id, read: false, ...o });
  it('groups by person, newest first, and counts what is unread', () => {
    const c = conversations([n(4, 'Ann'), n(3, 'Bo', { read: true }), n(2, 'Ann', { read: true }), n(1, 'Ann'), n(0, 'News', { message: false })]);
    expect(c.map((x) => [x.latest.title, x.latest.body, x.ids.length, x.unread, x.latest.read])).toEqual([['Ann', 'b4', 3, 2, false], ['Bo', 'b3', 1, 0, true]]);
  });
});

describe('glass over a live wallpaper', () => {
  const paper = (o: Partial<Paper> = {}): Paper => ({ tint: '#212121', accent: '#dedede', accent2: '#adadad', ...o });
  const s = (file: string, a: object = {}, kind: any = 'frosted') => ({ theme: 'snowfall', appearance: { ...defaults.appearance, ...a }, material: { ...defaults.material, kind }, wallpaper: { ...defaults.wallpaper, engine: 'wallpaper-engine', external: { file } } }) as any;
  it('takes its colours from the wallpaper until a look is chosen for it', () => {
    expect(resolve(s('a'), paper()).tint).toBe('#212121');
    expect(resolve(s('a', { chosenFor: 'a' }), paper()).tint).toBe(themes.find((t) => t.id === 'snowfall')!.tint);
    expect(followsPaper(s('b', { chosenFor: 'a' }))).toBe(true);
    expect(followsPaper(s('b', { follow: false }))).toBe(false);
    expect(followsPaper({ ...s('a'), wallpaper: { ...defaults.wallpaper, engine: 'aura' } } as any)).toBe(false);
  });
  it('shows the picture, and still carries white text over its lightest parts', () => {
    expect([0, 0.1, 0.5, 1].map((v) => +hold(v).toFixed(2))).toEqual([0, 0.1, 0.34, LIGHTEST]);
    for (const tint of ['#212121', '#12203a', '#3a1020']) for (const light of [[1, 1, 1], [1, 0.9, 0.5], [0.6, 1, 0.9]]) {
      const l = resolve(s('a'), paper({ tint }));
      const was = light[0] * 0.213 + light[1] * 0.715 + light[2] * 0.072; const grey = hold(was); const kept = light.map((v) => v * grey / was);
      const over = (cover: number, own: string) => hex(own).map((c, i) => c * cover + 255 * Math.max(0, grey + (kept[i] - grey) * l.material.saturation) * (1 - cover)) as [number, number, number];
      expect(l.held && l.material.opacity).toBeLessThanOrEqual(0.3);
      expect(contrast(hex(l.text), over(l.material.opacity, l.tint))).toBeGreaterThanOrEqual(6);
      expect(contrast(hex(l.text), over(FRAME, l.frame))).toBeGreaterThanOrEqual(6.5);
    }
  });
  it('leaves your own sliders alone', () => {
    const own = s('a'); own.material.opacity = 0.8;
    expect(resolve(own, paper()).material.opacity).toBe(0.8);
  });
});
