import { useCallback, useEffect, useRef, useState } from 'react';
import sheet from '../../shared/companions.json';
import { call, report } from '../lib/bridge';
import { bond, total, UNLOCKS, unlocked } from '../lib/bond';
import { feed, nameOf, outfit, useMeal, type Anim } from '../lib/cat';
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
  const [flip, setFlip] = useState(false);
  const [hearts, setHearts] = useState(0);
  const [say, setSay] = useState<string | null>(null);
  const spot = useRef<{ x: number; y: number } | null>(null);
  const layout = useRef(0);
  const walk = useRef(0);
  const falling = useRef(0);
  const until = useRef(0);
  const held = useRef(false);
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
  }, []);
  /** Ends whatever it was doing, a meal included. */
  const stop = useCallback(() => {
    setFed(0);
    halt();
  }, [halt]);

  const where = async () => {
    const p = await call<Spot>('companion_spot');
    if (!spot.current || layout.current !== p.layout) spot.current = { x: p.x, y: p.y };
    layout.current = p.layout;
    return p;
  };
  const bounds = () => {
    const [x, y, w, h] = m.work;
    return { x0: x, y0: y, x1: x + w - innerWidth * m.scale, y1: y + h - innerHeight * m.scale };
  };
  const goto = (x: number, y: number) => {
    const b = bounds();
    spot.current = { x: Math.max(b.x0, Math.min(b.x1, x)), y: Math.max(b.y0, Math.min(b.y1, y)) };
    return call<boolean>('companion_move', { x: Math.round(spot.current.x), y: Math.round(spot.current.y), layout: layout.current }).then((moved) => {
      if (moved) return;
      stop(); // The layout changed underneath, so start again from the new place.
      spot.current = null;
      until.current = 0;
      return where().then(() => undefined);
    }, report);
  };
  const stroll = useCallback(
    (tx: number, ty: number, speed = 62) => {
      stop();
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
        if (d <= step || held.current) {
          stop();
          play('idle', 1500);
          return;
        }
        if (Math.abs(tx - p.x) > 2) setFlip(tx < p.x);
        void goto(p.x + ((tx - p.x) / d) * step, p.y + ((ty - p.y) / d) * step);
      }, 33);
    },
    [m, play, stop],
  );

  // The window is re-created or moved by the engine when the layout changes, so read its place again.
  useEffect(() => {
    spot.current = null;
    void where().catch(report);
    return halt;
  }, [m, cfg.pos]);

  // It sits on the dock. When the dock slides away for a maximised program it hops down, and back up afterwards.
  const dock = moduleFor(s, 'dock', m.key);
  const perched = !cfg.pos && dock.enabled && !dock.autoHide && dock.edge === 'bottom';
  const down = perched && dock.hideMaximised && sh.covered.includes(m.id);
  const wasDown = useRef(false);
  useEffect(() => {
    if (hidden || !perched || down === wasDown.current) return;
    wasDown.current = down;
    stop();
    void where().then((p) => {
      const floor = bounds().y1;
      const to = down ? floor : floor - (dock.iconSize + dock.padding * 2 + dock.margin - 2) * m.scale;
      const began = performance.now();
      setAnim('held');
      until.current = Infinity;
      falling.current = window.setInterval(() => {
        const k = Math.min(1, (performance.now() - began) / 420);
        // A small hop first, then the landing.
        void goto(p.x, p.y + (to - p.y) * k * k - Math.sin(k * Math.PI) * 22 * m.scale);
        if (k < 1) return;
        clearInterval(falling.current);
        falling.current = 0;
        play('idle', 2500);
      }, 16);
    }, report);
  }, [down, perched, hidden, m]);

  // Routine: one decision every second at most, and none at all while hidden.
  useEffect(() => {
    if (hidden) return stop();
    let idleFor = 0;
    let beat = 0;
    const think = async () => {
      if (eating.current || held.current || walk.current || falling.current) return;
      if (cfg.followCursor && !busy) {
        const p = await where();
        const cx = p.x + (innerWidth * m.scale) / 2;
        const foot = p.y + innerHeight * m.scale - 40;
        if (Math.hypot(p.cx - cx, p.cy - foot) > 170 * m.scale && Date.now() > until.current - 1200) {
          const side = p.cx > cx ? -70 : 70;
          stroll(p.cx + side * m.scale - (innerWidth * m.scale) / 2, p.cy - innerHeight * m.scale + 40, 150);
          return;
        }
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
      else if (cfg.wander && spot.current) stroll(spot.current.x + rnd(-320, 320) * m.scale, spot.current.y);
      else play('idle', rnd(3000, 6000));
    };
    const t = setInterval(() => void think().catch(report), cfg.followCursor ? 300 : 1000);
    return () => clearInterval(t);
  }, [hidden, cfg.followCursor, cfg.wander, cfg.frequency, cfg.naps, fit.toy, busy, m, stroll, play, stop]);

  useEffect(() => {
    if (held.current) return;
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
    if (!eating.current) {
      stop();
      play('pet', 2400);
    }
    speak(n.title ? `${n.title}, on ${n.name}` : `${n.name}!`, 3600);
  }, [play, speak, stop]));
  useEvent('companion:feed', useCallback(() => {
    if (eating.current || held.current || falling.current) return;
    stop();
    setFed(Date.now());
  }, [stop]));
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
    void goto(g.x + dx * m.scale, g.y + dy * m.scale);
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
    play('idle', 2500);
    const b = bounds();
    const p = spot.current!;
    const pos = { x: (p.x - b.x0) / Math.max(1, b.x1 - b.x0), y: (p.y - b.y0) / Math.max(1, b.y1 - b.y0) };
    patch({ monitors: { [m.key]: { companion: { pos } } } });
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
        onContextMenu={() => !eating.current && feed(fit.food)}
        onPointerEnter={() => shown.current === 'sleep' && !busy && play('stretch', rounds('stretch', 1))}
      >
        <Sprite id={id} anim={shown.current} scale={scale} flip={flip} wear={fit.wear} thing={meal ? meal.level !== null && fit.food : { sleep: fit.bed, play: fit.toy }[shown.current as string]} level={meal?.level ?? 0} />
        {shown.current === 'sleep' && <Snore />}
      </div>
    </div>
  );
}
