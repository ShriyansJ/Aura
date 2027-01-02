import { useCallback, useEffect, useRef, useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import sheet from '../../shared/companions.json';
import { call, report } from '../lib/bridge';
import { bond, total, UNLOCKS, unlocked } from '../lib/bond';
import { feed, nameOf, outfit, useMeal, type Anim, type Placed, type Thing } from '../lib/cat';
import { beside, dockHeight, dockStands, type Ground, groundAt, type Leg, type Place, route } from '../lib/route';
import { addLog, type Arrival, focus, media, moduleFor, patch, settings, shell, useEvent, useMonitor, useRecords, useSettings } from '../lib/store';
import { day } from '../lib/time';
import { resolve } from '../theme/theme';
import { useLook } from '../theme/useLook';
import { useSteps } from '../ui/controls';
import { useRegion, type Rect } from '../ui/region';
import { BOX, Sprite } from '../ui/Sprite';

/** What it has from the first day is not news. */
const START = UNLOCKS.filter((u) => !u.at).length;
interface Spot {
  x: number;
  y: number;
  cx: number;
  cy: number;
  layout: number;
  /** Left and right end of the dock. Missing until it has said so. */
  dock: [number, number] | null;
}
/** How long `times` rounds of an animation take. */
const rounds = (a: Anim, times: number) => (sheet.animations[a].frames / sheet.animations[a].fps) * 1000 * times;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** The chosen cat, or the look's own when none is chosen or the choice no longer exists. */
export const catFor = (chosen: string | null, own: string) => (sheet.characters.some((c) => c.id === chosen) ? chosen! : own);

function Snore() {
  const i = useSteps(7, 2);
  return <div className="display pointer-events-none absolute text-[0.8rem] text-ink [text-shadow:0_1px_3px_rgb(0_0_0/.6)]" style={{ left: '88%', bottom: '34%', opacity: [0, 0.6, 1, 1, 0.8, 0.4, 0][i], transform: `translate(${i % 2 ? 2 : 0}px, ${-i * 4}px)` }}>z</div>;
}

export default function Companion() {
  useLook();
  const s = useSettings();
  const m = useMonitor();
  const cfg = moduleFor(s, 'companion', m.key);
  const id = catFor(cfg.character, resolve(s).theme.companion);
  const scale = cfg.size;
  const sh = shell.use();
  const session = focus.use();
  const tasks = useRecords<{ done: boolean }>('task').rows;
  const hidden = s.gaming.auto && s.gaming.hideCompanion && sh.fullscreen === m.id;

  const days = bond.use();
  const have = days && unlocked(total(days));
  const fit = outfit(cfg, have);
  const now = days?.find((d) => d.day === day());

  const [anim, setAnim] = useState<Anim>('idle');
  const [fed, setFed] = useState(0);
  const [food, setFood] = useState<Thing>('kibble');
  const [rate, setRate] = useState(1);
  const [flip, setFlip] = useState(false);
  const [hearts, setHearts] = useState(0);
  const [say, setSay] = useState<string | null>(null);
  const spot = useRef<{ x: number; y: number } | null>(null);
  const layout = useRef(0);
  const walk = useRef(0);
  const falling = useRef(0);
  const until = useRef(0);
  const held = useRef(false);
  /** Food is out to choose from, a bowl is waiting for it, and where it was before it went to eat. */
  const waiting = useRef(false);
  const bowl = useRef<Placed | null>(null);
  const home = useRef<Place | null>(null);
  const span = useRef<[number, number] | null>(null);
  /** Counts landings. */
  const [landed, setLanded] = useState(0);
  const busy = session?.ends ? (session.mode === 'work' || session.mode === 'custom' ? 'work' : 'sleep') : null;

  const speak = useCallback((text: string, ms = 4200) => {
    if (!settings.get().companion.speech) return;
    setSay(text);
    setTimeout(() => setSay((c) => (c === text ? null : c)), ms);
  }, []);
  /** Plays an animation for a while, then lets the routine choose again. */
  const play = useCallback((a: Anim, ms: number) => {
    setAnim(a);
    until.current = Date.now() + ms;
  }, []);
  const halt = useCallback(() => {
    clearInterval(walk.current);
    clearInterval(falling.current);
    walk.current = falling.current = 0;
    setRate(1);
  }, []);
  /** Ends whatever it was doing, a meal included. */
  const stop = useCallback(() => {
    setFed(0);
    halt();
  }, [halt]);

  const where = async () => {
    const p = await call<Spot>('companion_spot');
    if (!spot.current || layout.current !== p.layout) {
      spot.current = { x: p.x, y: p.y };
      next.current = null;
    }
    layout.current = p.layout;
    span.current = p.dock;
    return p;
  };
  const bounds = () => {
    const [x, y, w, h] = m.work;
    return { x0: x, y0: y, x1: x + w - innerWidth * m.scale, y1: y + h - innerHeight * m.scale };
  };
  const goto = (x: number, y: number) => {
    const b = bounds();
    spot.current = { x: Math.max(b.x0, Math.min(b.x1, x)), y: Math.max(b.y0, Math.min(b.y1, y)) };
    next.current = spot.current;
    if (!sending.current) void send();
  };
  // One at a time and only the newest, because calls made together can arrive in any order.
  const next = useRef<Place | null>(null);
  const sending = useRef(false);
  const send = async () => {
    sending.current = true;
    try {
      while (next.current) {
        const { x, y } = next.current;
        next.current = null;
        if (await call<boolean>('companion_move', { x: Math.round(x), y: Math.round(y), layout: layout.current })) continue;
        stop(); // The layout changed underneath, so start again from the new place.
        next.current = spot.current = null;
        until.current = 0;
        await where();
      }
    } catch (e) {
      report(e);
    }
    sending.current = false;
  };
  const pace = useCallback(
    (tx: number, ty: number, speed: number, then: () => void) => {
      halt();
      if (speed > 100) setRate(Math.min(2.4, speed / 100));
      const b = bounds();
      tx = Math.max(b.x0, Math.min(b.x1, tx));
      ty = Math.max(b.y0, Math.min(b.y1, ty));
      let last = performance.now();
      setAnim('walk');
      until.current = Infinity;
      walk.current = window.setInterval(() => {
        const p = spot.current!;
        const now = performance.now();
        const d = Math.hypot(tx - p.x, ty - p.y);
        const step = (speed * m.scale * Math.min(100, now - last)) / 1000;
        last = now;
        if (held.current) return halt();
        if (d <= step) {
          halt();
          goto(tx, ty);
          return then();
        }
        if (Math.abs(tx - p.x) > 2) setFlip(tx < p.x);
        goto(p.x + ((tx - p.x) / d) * step, p.y + ((ty - p.y) / d) * step);
      }, speed > 100 ? 16 : 33);
    },
    [m, halt],
  );
  // Its feet, in the same place on every display.
  const feet = (): Place => ({ x: spot.current!.x + (innerWidth * m.scale) / 2, y: spot.current!.y + innerHeight * m.scale });
  const hop = (to: Place, then: () => void) => {
    halt();
    const a = feet();
    const began = performance.now();
    const ms = 300 + 11 * Math.sqrt(Math.abs(to.y - a.y));
    const high = (to.y < a.y ? 34 : 20) * m.scale;
    if (Math.abs(to.x - a.x) > 2) setFlip(to.x < a.x);
    setAnim('held');
    until.current = Infinity;
    falling.current = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - began) / ms);
      const x = a.x + (to.x - a.x) * k;
      const y = a.y + (to.y - a.y) * (to.y > a.y ? k * k : k) - Math.sin(k * Math.PI) * high;
      goto(x - (innerWidth * m.scale) / 2, y - innerHeight * m.scale);
      if (k < 1) return;
      halt();
      then();
    }, 16);
  };
  const travel = (legs: Leg[], speed: number, then: () => void) => {
    const [l, ...rest] = legs;
    if (!l) return then();
    const on = () => travel(rest, speed, then);
    if (l.hop) hop(l, on);
    else pace(l.x - (innerWidth * m.scale) / 2, l.y - innerHeight * m.scale, speed, on);
  };
  // What it can stand on: the bottom of the screen, and the dock while it is out.
  const dock = moduleFor(s, 'dock', m.key);
  const stands = dockStands(dock, sh.covered.includes(m.id));
  const top = dockHeight(dock);
  const ground = (): Ground => {
    const floor = m.work[1] + m.work[3];
    return { floor, dock: stands && span.current ? { from: span.current[0], to: span.current[1], y: floor - Math.round(top * m.scale) } : null };
  };
  /** Down to what is below it, with a small bounce. */
  const fall = (y: number, then: () => void) => {
    const a = feet();
    if (y < a.y) return hop({ x: a.x, y }, then);
    halt();
    const began = performance.now();
    const d = (y - a.y) / m.scale;
    const down = Math.max(140, Math.sqrt((2 * d) / 2600) * 1000);
    const bounce = Math.min(20, 4 + d * 0.05);
    const back = Math.sqrt((8 * bounce) / 2600) * 1000;
    let hit = false;
    setAnim('held');
    until.current = Infinity;
    falling.current = window.setInterval(() => {
      const t = performance.now() - began;
      const k = Math.min(1, (t - down) / back);
      if (k > 0 && !hit) {
        hit = true;
        setLanded((n) => n + 1);
      }
      goto(a.x - half, (t < down ? a.y + (y - a.y) * (t / down) ** 2 : y - bounce * m.scale * 4 * k * (1 - k)) - innerHeight * m.scale);
      if (k < 1) return;
      halt();
      then();
    }, 16);
  };
  /** Somewhere in the air, where it stays when there is no gravity. */
  const floats = () => !cfg.gravity && Math.abs(feet().y - groundAt(ground(), feet().x)) > 3;
  /** Remembers where it is. `up` is on the dock. */
  const live = (up: boolean) => {
    const b = bounds();
    const part = (v: number, from: number, to: number) => (v - from) / Math.max(1, to - from);
    patch({ monitors: { [m.key]: { companion: { pos: { x: part(spot.current!.x, b.x0, b.x1), y: floats() ? part(spot.current!.y, b.y0, b.y1) : 1, up } } } } });
  };
  /** Nothing holds it up, or something has come up under it. Returns whether it moves. */
  const settle = async () => {
    await where();
    if (!cfg.gravity || held.current || walk.current || falling.current || (stands && !span.current)) return false;
    const y = groundAt(ground(), feet().x);
    if (Math.abs(feet().y - y) <= 3) return false;
    fall(y, () => {
      play('idle', 1500);
      // It hung in the air until now, and should not go back up there.
      if ((cfg.pos?.y ?? 1) < 1) live(y < ground().floor);
    });
    return true;
  };
  const size = scale * m.scale;
  const half = (innerWidth * m.scale) / 2;
  const reach = (x: number) => Math.max(bounds().x0 + half, Math.min(bounds().x1 + half, x));
  const walkTo = (x: number, speed: number, then: () => void) => (floats() ? travel([{ x, y: feet().y, hop: false }], speed, then) : travel(route(feet(), { x, y: groundAt(ground(), x) }, ground(), 14 * size), speed, then));
  /** A few steps, mostly without leaving the dock or the floor. */
  const wander = (dx: number) => {
    const a = feet();
    const g = ground();
    let x = reach(a.x + dx);
    if (!floats() && Math.abs(groundAt(g, x) - a.y) > 3 && Math.random() < 0.7) x = reach(a.x - dx);
    walkTo(x, 62, () => play('idle', 1500));
  };
  const toBowl = async () => {
    await where();
    const b = bowl.current;
    if (!b || held.current || walk.current || falling.current || eating.current) return;
    const at = feet();
    home.current ??= at;
    const g = ground();
    const to = beside(b, at.x, g, size, bounds().x0 + half, bounds().x1 + half);
    const far = Math.abs(to.x - at.x) / m.scale;
    travel(route(at, { x: to.x, y: b.y }, g, 14 * size), Math.max(130, Math.min(330, far / 3.5)), () => {
      bowl.current = null;
      setFlip(to.flip);
      setFood(b.food as Thing);
      setFed(Date.now());
      addLog('feed', day(), b.food);
      void emit('companion:feed', b.food);
      void emit('meal:taken');
    });
  };
  const goHome = async () => {
    await where();
    const h = home.current;
    home.current = null;
    if (!h || cfg.followCursor || held.current || Math.abs(h.y - feet().y) <= 3) return;
    const rest = () => play('idle', 2000);
    // Back up to where it hung in the air.
    walkTo(h.x, Math.max(110, Math.min(260, Math.abs(h.x - feet().x) / m.scale / 5)), () => (cfg.gravity || Math.abs(h.y - feet().y) <= 3 ? rest() : hop(h, rest)));
  };
  /** Let go after being carried: it drops, and lives there from now on. */
  const letGo = async () => {
    await where();
    const g = ground();
    const y = groundAt(g, feet().x);
    const done = () => {
      play('idle', 1500);
      live(!floats() && y < g.floor);
    };
    if (!floats() && Math.abs(feet().y - y) > 1) fall(y, done);
    else done();
  };
  const able = { toBowl, goHome, settle, wander, walkTo, letGo };
  const act = useRef(able);
  act.current = able;

  // The window is re-created or moved by the engine when the layout changes, so read its place again.
  useEffect(() => {
    spot.current = null;
    void where().catch(report);
    return () => {
      // Cut short, so it has to decide again.
      if (walk.current || falling.current) until.current = 0;
      halt();
    };
  }, [m, cfg.pos?.x, cfg.pos?.y, cfg.pos?.up]);

  // When the dock slides away for a maximised program it drops to the floor, and hops back up afterwards.
  useEffect(() => {
    if (hidden) return;
    if (!held.current && (walk.current || falling.current)) {
      halt();
      until.current = 0;
    }
    void act.current.settle().catch(report);
  }, [stands, top, hidden, cfg.gravity, m]);

  // Routine: one decision every second at most, and none at all while hidden.
  useEffect(() => {
    if (hidden) {
      waiting.current = false;
      bowl.current = home.current = null;
      return stop();
    }
    let idleFor = 0;
    let beat = 0;
    const think = async () => {
      if (held.current || walk.current || falling.current) return;
      if (await act.current.settle()) return;
      if (eating.current || held.current || walk.current || falling.current) return;
      if (bowl.current) return Date.now() < until.current ? undefined : act.current.toBowl();
      if (waiting.current) return;
      if (home.current) return Date.now() < until.current ? undefined : act.current.goHome();
      if (cfg.followCursor && !busy) {
        const p = await where();
        const cx = p.x + (innerWidth * m.scale) / 2;
        const side = (p.cx > cx ? -70 : 70) * m.scale;
        if (!cfg.gravity) {
          const foot = p.y + innerHeight * m.scale - 40;
          if (Math.hypot(p.cx - cx, p.cy - foot) > 170 * m.scale && Date.now() > until.current - 1200) return pace(p.cx + side - half, p.cy - innerHeight * m.scale + 40, 150, () => play('idle', 1500));
        } else if (Math.abs(p.cx - cx) > 130 * m.scale && Date.now() > until.current - 1200) return act.current.walkTo(reach(p.cx + side), 150, () => play('idle', 1500));
      }
      if (Date.now() < until.current) return;
      if (busy) return setAnim(busy);
      if (beat++ % 15 === 0) idleFor = await call<number>('idle_seconds');
      if (idleFor > 240 && cfg.naps) return play('sleep', 20_000);
      if (shown.current === 'sleep') return play('stretch', rounds('stretch', 1));
      const calm = 1 / Math.max(0.1, cfg.frequency);
      const r = Math.random();
      if (r < 0.28) play('idle', rnd(3000, 7000) * calm);
      else if (r < 0.5) play('sit', rnd(5000, 12000) * calm);
      else if (r < 0.6) play('groom', rounds('groom', Math.ceil(rnd(1, 4))));
      else if (r < 0.7 && fit.toy) play('play', rounds('play', Math.ceil(rnd(3, 8))));
      else if (r < 0.82 && cfg.naps) play('sleep', rnd(9000, 20000) * calm);
      else if (cfg.wander && spot.current) act.current.wander(rnd(-320, 320) * m.scale);
      else play('idle', rnd(3000, 6000));
    };
    const t = setInterval(() => void think().catch(report), cfg.followCursor ? 300 : 1000);
    return () => clearInterval(t);
  }, [hidden, cfg.followCursor, cfg.gravity, cfg.wander, cfg.frequency, cfg.naps, fit.toy, busy, m, play, stop]);

  useEffect(() => {
    if (held.current || waiting.current || bowl.current) return;
    until.current = 0;
    if (busy) {
      stop();
      setAnim(busy);
      speak(busy === 'work' ? "Let's focus" : 'Break time');
    }
  }, [busy]);
  // Looks up when a message arrives, without reading it out.
  useEvent<Arrival>('notify:new', useCallback((n) => {
    if (!settings.get().companion.tells || !n.popup || !n.message || held.current || falling.current) return;
    if (!eating.current && !bowl.current) {
      stop();
      play('pet', 2400);
    }
    speak(n.title ? `${n.title}, on ${n.name}` : `${n.name}!`, 3600);
  }, [play, speak, stop]));
  // Food comes out: it sits up and follows it with its eyes.
  const watching = useRef(0);
  useEvent<boolean>('meal:state', useCallback((out) => {
    clearInterval(watching.current);
    const was = waiting.current || !!bowl.current;
    waiting.current = out;
    if (!out) {
      bowl.current = null;
      if (!was || eating.current || held.current) return;
      halt();
      return play('idle', 1500);
    }
    if (!eating.current && !held.current && !falling.current) {
      halt();
      play(shown.current === 'sleep' ? 'stretch' : 'sit', rounds('stretch', 1));
    }
    speak('Food?', 3000);
    watching.current = window.setInterval(() => {
      if (!waiting.current || eating.current || held.current || falling.current) return;
      if (Date.now() > until.current) setAnim('sit');
      void where().then((p) => {
        const mid = p.x + (innerWidth * m.scale) / 2;
        if (waiting.current && Math.abs(p.cx - mid) > 24 * m.scale) setFlip(p.cx < mid);
      }, report);
    }, 250);
  }, [halt, play, speak, m]));
  useEffect(() => () => clearInterval(watching.current), []);
  useEvent<Placed>('meal:placed', useCallback((p) => {
    clearInterval(watching.current);
    waiting.current = false;
    if (p.monitor !== m.key) return void (until.current = 0);
    bowl.current = p;
    speak(`${nameOf(p.food)}!`, 2200);
    if (eating.current || held.current || falling.current) return; // It goes as soon as it can.
    halt();
    play('celebrate', 650);
    setTimeout(() => void act.current.toBowl().catch(report), 660);
  }, [halt, play, speak, m]));
  const meal = useMeal(fed, () => {
    setFed(0);
    play('pet', 2600);
    setHearts((n) => n + 1);
    speak('Thank you!', 2600);
  });
  const eating = useRef(false);
  eating.current = !!fed;
  const shown = useRef<Anim>('idle');
  shown.current = meal?.anim ?? anim;

  // Something new to wear, eat or play with, told once.
  const many = have?.length ?? 0;
  useEffect(() => {
    if (!many || hidden || eating.current || held.current || cfg.seen >= many) return;
    const fresh = have!.slice(Math.max(cfg.seen, START));
    patch({ companion: { seen: many } });
    if (!fresh.length) return;
    stop();
    play('celebrate', rounds('celebrate', 7));
    speak(fresh.length === 1 ? `New: ${nameOf(fresh[0])}!` : `${fresh.length} new things for me!`, 6000);
  }, [many, hidden, cfg.seen, fed]);
  useEvent<{ mode: string }>('focus:finished', useCallback((d) => {
    stop();
    play('celebrate', 5200);
    speak(d.mode === 'work' || d.mode === 'custom' ? 'Session done. Nice work!' : 'Break over. Ready?', 5200);
  }, [play, speak, stop]));

  // Things worth saying, all true. At most one every ten minutes or so.
  const facts = useRef<() => string | null>(() => null);
  facts.current = () => {
    const hour = new Date().getHours();
    const open = tasks?.filter((t) => !t.done).length ?? 0;
    const t = media.get();
    const list = [open > 0 && `${open} ${open === 1 ? 'task' : 'tasks'} left`, hour < 5 && "It's late. Bed?", t?.playing && `♪ ${t.title}`, days && !now?.meals && hour > 8 && 'I could eat', hour === 12 && 'Lunch?'].filter(Boolean) as string[];
    return list[Math.floor(Math.random() * list.length)] ?? null;
  };
  useEffect(() => {
    if (hidden || !cfg.speech) return;
    const t = setInterval(() => {
      const f = Math.random() < 0.5 && !busy && facts.current();
      if (f) speak(f);
    }, 300_000);
    return () => clearInterval(t);
  }, [hidden, cfg.speech, busy, speak]);

  // Dragging and petting.
  const grab = useRef<{ sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);
  const press = (e: React.PointerEvent) => {
    if (e.button || !spot.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    stop();
    grab.current = { sx: e.screenX, sy: e.screenY, ...spot.current, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    const [dx, dy] = [e.screenX - g.sx, e.screenY - g.sy];
    if (!g.moved && Math.hypot(dx, dy) < 6) return;
    if (!g.moved) {
      g.moved = held.current = true;
      setAnim('held');
    }
    goto(g.x + dx * m.scale, g.y + dy * m.scale);
  };
  const up = () => {
    const g = grab.current;
    grab.current = null;
    held.current = false;
    if (!g) return;
    if (!g.moved) {
      play('pet', 1900);
      setHearts((n) => n + 1);
      if (days && (now?.pets ?? 0) < 5) addLog('pet', day());
      return;
    }
    home.current = null;
    void act.current.letGo().catch(report);
  };

  const w = BOX[0] * scale;
  const h = sheet.tall * scale;
  /** Everything it may cover: hats reach above its box. */
  const all: Rect = [innerWidth / 2 - w / 2, innerHeight - sheet.floor * scale, w, sheet.floor * scale];
  const lively = ['celebrate', 'walk', 'held', 'play', 'stretch'].includes(shown.current) || fit.wear.length > 0;
  const bubbleW = 190;
  useRegion(hidden ? [] : [[innerWidth / 2 - w * 0.36, innerHeight - h * 0.86, w * 0.72, h * 0.86], ...(say || hearts ? [[innerWidth / 2 - bubbleW / 2 - 10, Math.max(0, innerHeight - h - 64), bubbleW + 20, 64 + h * 0.3] as Rect] : []), lively ? all : [innerWidth / 2 - w / 2, innerHeight - h * 0.5, w, h * 0.5]]);

  if (hidden) return null;
  return (
    <div className="relative h-full">
      {say && (
        <div key={say} className="rise absolute left-1/2 max-w-47.5 -translate-x-1/2 truncate rounded-2xl rounded-bl-sm bg-tint px-3 py-1.5 text-[0.78rem] shadow-md shadow-black/30" style={{ bottom: h + 6 + (fit.wear.some((x) => sheet.wear[x].slot === 'head') ? 5 * scale : 0) }}>{say}</div>
      )}
      {hearts > 0 && <div key={hearts} className="pointer-events-none absolute left-1/2 text-2xl text-accent opacity-0 [animation:float-up_1.4s_ease-out]" style={{ bottom: h * 0.92, marginLeft: w * 0.12 }}>♥</div>}
      <div
        role="button"
        aria-label={cfg.name || sheet.characters.find((c) => c.id === id)!.name}
        className="absolute left-1/2 touch-none"
        style={{ bottom: -(BOX[1] - sheet.tall) * scale, marginLeft: -w / 2 }}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={feed}
        onPointerEnter={() => shown.current === 'sleep' && !busy && play('stretch', rounds('stretch', 1))}
      >
        <div key={landed} className={landed ? 'origin-bottom animate-[plop_.34s_ease-out]' : ''}>
        <Sprite id={id} anim={shown.current} scale={scale} flip={flip} rate={shown.current === 'walk' ? rate : 1} wear={fit.wear} thing={meal ? meal.level !== null && food : { sleep: fit.bed, play: fit.toy }[shown.current as string]} level={meal?.level ?? 0} />
        </div>
        {shown.current === 'sleep' && <Snore />}
      </div>
    </div>
  );
}
