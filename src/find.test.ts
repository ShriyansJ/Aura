import { describe, expect, it, vi } from 'vitest';
import companions from '../shared/companions.json';
import defaults from '../shared/defaults.json';
import { hearts, total, unlocked, UNLOCKS, upNext, type BondDay } from './lib/bond';
import { MEAL, MEAL_MS, nameOf, outfit, slotOf } from './lib/cat';
import { fits, slip, sum, timer } from './lib/find';
import { advise, undoOf, type Cost, type Machine } from './lib/speed';
import { settingsIndex, windowsPages } from './settings/index';
import rust from '../src-tauri/src/quick.rs?raw';

vi.mock('./lib/bridge', () => ({ boot: {}, call: async () => null, on: () => () => {}, run: () => {}, report: () => {} }));
const pages = import.meta.glob<string>('./settings/*.tsx', { query: '?raw', import: 'default', eager: true });

describe('search', () => {
  const best = (q: string) => settingsIndex.map((s) => ({ s, n: fits(q, s.name, `${s.words} ${s.page}`) })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => `${x.s.page}: ${x.s.name}`);
  it('finds things by name, by other words and with a slip', () => {
    expect(best('icon size')[0]).toBe('dock: Icon size');
    expect(best('bigger text')[0]).toBe('appearance: Text size');
    expect(best('backup')[0]).toMatch(/^general: Back/);
    expect(best('lyrcis')).toContain('notch: Lyrics');
    expect(best('fps')[0]).toBe('performance: Effects frame rate');
    expect(best('autohide dock')[0]).toBe('dock: Always hide until the pointer reaches the edge');
    expect(best('hide taskbar')[0]).toBe('general: Windows taskbar');
    expect(best('hat')[0]).toBe('companion: Its things');
    expect(best('optimize')[0]).toBe('performance: Speed check');
    expect(best('qqqq')).toEqual([]);
  });
  it('needs every word, and prefers the closest name', () => {
    expect(fits('dark pink', 'Dark forest')).toBe(0);
    expect(fits('spot', 'Spotify')).toBeGreaterThan(fits('spot', 'Hotspot Shield'));
    expect(fits('cafe', 'Café')).toBe(100);
    expect(fits('wifi', 'Wi-Fi')).toBe(100);
    expect(fits('', 'Anything')).toBe(0);
  });
  it('allows one slip, not two', () => {
    expect([slip('wallpaper', 'walpaper'), slip('dokc', 'dock'), slip('clock', 'click')]).toEqual([true, true, true]);
    expect([slip('dock', 'duke'), slip('sound', 'pound s')]).toEqual([false, false]);
  });
  it('does sums', () => {
    for (const [q, n] of [['2+2', 4], ['2 + 3 * 4', 14], ['(2+3)*4', 20], ['18% of 240', 43.2], ['200 + 10%', 220], ['200 - 10%', 180], ['1,250 / 2', 625], ['2^10', 1024], ['2^3^2', 512], ['0.1+0.2', 0.3], ['12 x 12', 144], ['-5 + 8', 3], ['10 / 4 =', 2.5], ['7 × 6', 42], ['2*-3', -6], ['50%*80', 40]] as const) expect(sum(q), q).toBe(n);
    for (const q of ['42', '2027-', 'dock', '1/0', '(2+3', '2++', 'alert(1)', '', '5 apples + 2']) expect(sum(q), q).toBeNull();
  });
  it('reads timers', () => {
    expect(['timer 10', 'focus 25 min', '10 minute timer', 'timer for 1h', 'set a timer for 5'].map(timer)).toEqual([10, 25, 10, 60, 5]);
    expect(['timer', 'focus', 'timer 0', '10', 'timer 900'].map(timer)).toEqual([null, null, null, null, null]);
  });
});

describe('the index of settings', () => {
  const read = (f: string) => pages[`./settings/${f}.tsx`];
  /** Where each page is written. */
  const source: Record<string, [string, string[]][]> = {
    general: [['Settings', ['General']], ['updates', ['Updates']], ['backups', ['Backups']]], tools: [['tools', ['Tools']]], desktop: [['Settings', ['DesktopPage']]], notch: [['Settings', ['Notch']]], dock: [['Settings', ['Dock']]],
    games: [['games', ['GamesPage']]], gaming: [['Settings', ['Gaming']]], performance: [['Settings', ['Performance', 'PowerPlan']], ['speed', ['SpeedCheck']]], system: [['Settings', ['System']]], appearance: [['Settings', ['Appearance']]], widgets: [['Settings', ['Widgets']]], about: [['Settings', ['About']]],
    focus: [['focus', ['FocusPage']]], companion: [['cat', ['CatPage', 'Things']]], themes: [['looks', ['Pointers', 'OnDesktop', 'LooksPage']]], wallpapers: [['gallery', ['Wallpapers']]], materials: [['gallery', ['Materials']]],
    music: [['connections', ['Music']], ['spotify', ['SpotifyAccount']]], discord: [['connections', ['Discord']]], messages: [['connections', ['Messages', 'Source']]], notifications: [['connections', ['Notifications', 'Source', 'Apps']]],
  };
  const body = (file: string, fn: string) => {
    const s = read(file);
    const i = s.search(new RegExp(`(function ${fn}\\(|const ${fn} = )`));
    expect(i, `${fn} in ${file}`).toBeGreaterThanOrEqual(0);
    const next = s.slice(i + 10).search(/\n(\/\*\*|export |function |const |type |interface )/);
    return s.slice(i, next < 0 ? undefined : i + 10 + next);
  };
  const text = (page: string) => source[page].flatMap(([f, fns]) => fns.map((fn) => body(f, fn))).join('\n');
  // Steps of a setup, explanations and things that are shown rather than set.
  const skip = ['Application ID', 'Client ID', 'Call in the notch', 'In the notch', 'On the desktop', 'Muting', 'This track', 'Not available', 'None yet', 'Try it', 'Windows notification settings', 'Hold back during focus sessions', 'Change wallpaper on', 'Add to', 'Wallpaper options', 'Fine-tune the glass', 'Details', 'Wallpapers, cats and pointers', 'Weather', 'Image tools', 'Drawing', 'Typefaces and icons', 'Nothing to change'];
  it('names every setting on every page', () => {
    for (const page of Object.keys(source)) {
      const named = [...text(page).matchAll(/\.(?:toggle|slider|pick)\('\w+', (?:'([^']+)'|"([^"]+)")|<Line [^>]*?name="([^"]+)"|<Row name="([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
      const have = settingsIndex.filter((s) => s.page === page).map((s) => s.name);
      for (const n of named) if (!skip.includes(n)) expect(have, `${n}, on ${page}`).toContain(n);
    }
  });
  it('only names what is there, and only switches what can be', () => {
    expect([...new Set(settingsIndex.map((s) => s.page))].sort()).toEqual(Object.keys(source).sort());
    for (const s of settingsIndex) {
      if (s.name !== 'Display') expect(text(s.page), `${s.name}, on ${s.page}`).toContain(s.name);
      if (s.under) expect(text(s.page), s.under).toContain(s.under);
      if (!s.flip) continue;
      const [m, k] = s.flip.split('.');
      expect(typeof (defaults as any)[m][k], s.flip).toBe('boolean');
    }
    expect(new Set(settingsIndex.map((s) => `${s.page} ${s.name}`)).size).toBe(settingsIndex.length);
  });
  it('knows only the Windows pages Rust opens', () => {
    for (const [id] of windowsPages) expect(rust).toContain(`"${id}" => "`);
  });
});

describe('the cat', () => {
  const d = (o: Partial<BondDay> = {}): BondDay => ({ day: '2027-01-02', minutes: 0, sessions: 0, meals: 0, pets: 0, ...o });
  it('earns hearts, with a limit to each way', () => {
    expect(hearts(d())).toBe(20);
    expect(hearts(d({ minutes: 125, sessions: 1, meals: 1, pets: 2 }))).toBe(20 + 20 + 10 + 5 + 2);
    expect(hearts(d({ minutes: 9999, sessions: 99, meals: 99, pets: 99 }))).toBe(140);
    expect(total([d(), d()])).toBe(40);
  });
  it('unlocks everything in turn, over weeks rather than days', () => {
    expect(new Set(UNLOCKS.map((u) => u.id))).toEqual(new Set([...Object.keys(companions.things), ...Object.keys(companions.wear)]));
    expect(UNLOCKS.every((u, i) => !i || u.at >= UNLOCKS[i - 1].at)).toBe(true);
    expect(unlocked(0)).toEqual(['kibble', 'bell']);
    expect(unlocked(hearts(d({ minutes: 60 })))).toContain('milk');
    expect(upNext(50)).toMatchObject({ id: 'yarn', left: 30, part: 0.4 });
    expect(upNext(1e6)).toBeNull();
    // At 110 hearts on a usual day, everything takes about seven weeks.
    expect(UNLOCKS.at(-1)!.at / 110).toBeGreaterThan(40);
    for (const u of UNLOCKS) expect(nameOf(u.id) && slotOf(u.id)).toBeTruthy();
  });
  it('only uses what it has, in its place', () => {
    const c = { food: 'cake', toy: 'yarn', bed: 'yarn', head: 'crown', neck: 'bell', face: 'nonsense' };
    expect(outfit(c, ['kibble', 'bell', 'yarn'])).toEqual({ wear: ['bell'], food: 'kibble', toy: 'yarn', bed: null });
    expect(outfit(c, null)).toMatchObject({ wear: ['bell', 'crown'], food: 'cake' });
  });
  it('empties its bowl before it washes', () => {
    const levels = MEAL.map((m) => m.level);
    expect(levels).toEqual([0, 0, 1, 2, 3, 4, null]);
    expect(MEAL.every((m, i) => (i ? m.at > MEAL[i - 1].at : m.at === 0) && m.anim in companions.animations)).toBe(true);
    expect(MEAL_MS).toBeGreaterThan(MEAL.at(-1)!.at);
  });
});

describe('speed check', () => {
  const s = defaults as any;
  const cost = (core: number, graphics: number | null = 1): Cost => ({ core, pc: core / 20, graphics, memory: 3e8, processes: 7 });
  const fast: Machine = { processor: 'x', cores: 20, memory: 32e9, hz: 240 };
  const ids = (...a: Parameters<typeof advise>) => advise(...a).map((t) => t.id);
  it('uses the room a fast PC has, and spares a slow one', () => {
    expect(ids(s, cost(8), cost(4), fast)).toEqual(['smoother']);
    expect(ids(s, cost(60), cost(10), fast)).toEqual(['calmer', 'fewer']);
    expect(ids(s, cost(20, 30), cost(18, 5), fast)).toEqual(['calmer', 'fewer']);
    expect(ids(s, cost(8), cost(4), { ...fast, cores: 4 })).toEqual(['calmer', 'fewer']);
    expect(ids(s, cost(8), null, fast)).toEqual([]);
  });
  it('points out what was switched off, and can undo itself', () => {
    const off = { ...s, gaming: { ...s.gaming, auto: false }, performance: { ...s.performance, pauseWhenCovered: false } };
    const tips = advise(off, cost(5), null, fast);
    expect(tips.map((t) => t.id)).toEqual(['covered', 'games']);
    expect(undoOf(off, tips[0].patch)).toEqual({ performance: { pauseWhenCovered: false } });
  });
});
