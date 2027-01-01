import { useCallback, useEffect, useRef, useState } from 'react';
import sheet from '../../shared/companions.json';
import { call, report } from '../lib/bridge';
import { type Arrival, focus, media, moduleFor, patch, settings, shell, useEvent, useMonitor, useRecords, useSettings } from '../lib/store';
import { resolve } from '../theme/theme';
import { useLook } from '../theme/useLook';
import { useSteps } from '../ui/controls';
import { useRegion } from '../ui/region';

type Anim = keyof typeof sheet.animations;
interface Spot {
  x: number;
  y: number;
  cx: number;
  cy: number;
  layout: number;
}
const [CW, CH] = sheet.cell;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** The chosen cat, or the look's own when none is chosen or the choice no longer exists. */
export const catFor = (chosen: string | null, own: string) => (sheet.characters.some((c) => c.id === chosen) ? chosen! : own);

/** One looping animation from a character's sheet. */
export function Sprite({ id, anim, scale, flip }: { id: string; anim: Anim; scale: number; flip?: boolean }) {
  const a = sheet.animations[anim];
  const i = useSteps(a.frames, a.fps);
  return (
    <div
      style={{
        width: CW * scale,
        height: CH * scale,
        backgroundImage: `url(/companions/${id}.png)`,
        backgroundSize: `${CW * sheet.columns * scale}px auto`,
        backgroundPosition: `${-i * CW * scale}px ${-a.row * CH * scale}px`,
        imageRendering: 'pixelated',
        transform: flip ? 'scaleX(-1)' : undefined,
      }}
    />
  );
}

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

  const [anim, setAnim] = useState<Anim>('idle');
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
  const stop = useCallback(() => {
    clearInterval(walk.current);
    clearInterval(falling.current);
    walk.current = falling.current = 0;
  }, []);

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
    return stop;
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
      if (held.current || walk.current || falling.current) return;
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
      const calm = 1 / Math.max(0.1, cfg.frequency);
      const r = Math.random();
      if (r < 0.34) play('idle', rnd(3000, 7000) * calm);
      else if (r < 0.64) play('sit', rnd(5000, 12000) * calm);
      else if (r < 0.78 && cfg.naps) play('sleep', rnd(9000, 20000) * calm);
      else if (cfg.wander && spot.current) stroll(spot.current.x + rnd(-320, 320) * m.scale, spot.current.y);
      else play('idle', rnd(3000, 6000));
    };
    const t = setInterval(() => void think().catch(report), cfg.followCursor ? 300 : 1000);
    return () => clearInterval(t);
  }, [hidden, cfg.followCursor, cfg.wander, cfg.frequency, cfg.naps, busy, m, stroll, play, stop]);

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
    stop();
    play('pet', 2400);
    speak(n.title ? `${n.title}, on ${n.name}` : `${n.name}!`, 3600);
  }, [play, speak, stop]));
  const meal = useRef(0);
  useEvent('companion:feed', useCallback(() => {
    if (held.current || falling.current) return;
    stop();
    play('eat', 7000);
    clearTimeout(meal.current);
    meal.current = window.setTimeout(() => {
      play('pet', 2600);
      setHearts((n) => n + 1);
      speak('Thank you!', 2600);
    }, 6200);
  }, [play, speak, stop]));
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
    const list = [open > 0 && `${open} ${open === 1 ? 'task' : 'tasks'} left`, hour < 5 && "It's late. Bed?", t?.playing && `♪ ${t.title}`, hour === 12 && 'Lunch?'].filter(Boolean) as string[];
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
      return;
    }
    play('idle', 2500);
    const b = bounds();
    const p = spot.current!;
    const pos = { x: (p.x - b.x0) / Math.max(1, b.x1 - b.x0), y: (p.y - b.y0) / Math.max(1, b.y1 - b.y0) };
    patch({ monitors: { [m.key]: { companion: { pos } } } });
  };

  const w = CW * scale;
  const h = sheet.floor * scale;
  const bubbleW = 190;
  useRegion(hidden ? [] : [[innerWidth / 2 - w * 0.36, innerHeight - h * 0.86, w * 0.72, h * 0.86], ...(say || hearts ? [[innerWidth / 2 - bubbleW / 2 - 10, Math.max(0, innerHeight - h - 64), bubbleW + 20, 64 + h * 0.3] as [number, number, number, number]] : []), ...(anim === 'celebrate' || anim === 'walk' || anim === 'held' ? [[innerWidth / 2 - w / 2, innerHeight - CH * scale, w, CH * scale] as [number, number, number, number]] : [[innerWidth / 2 - w / 2, innerHeight - h * 0.5, w, h * 0.5] as [number, number, number, number]])]);

  if (hidden) return null;
  return (
    <div className="relative h-full">
      {say && (
        <div key={say} className="rise absolute left-1/2 max-w-47.5 -translate-x-1/2 truncate rounded-2xl rounded-bl-sm bg-tint px-3 py-1.5 text-[0.78rem] shadow-md shadow-black/30" style={{ bottom: h + 6 }}>{say}</div>
      )}
      {hearts > 0 && <div key={hearts} className="pointer-events-none absolute left-1/2 text-2xl text-accent opacity-0 [animation:float-up_1.4s_ease-out]" style={{ bottom: h * 0.92, marginLeft: w * 0.12 }}>♥</div>}
      <div
        role="button"
        aria-label={cfg.name || sheet.characters.find((c) => c.id === id)!.name}
        className="absolute left-1/2 touch-none"
        style={{ bottom: -(CH - sheet.floor) * scale, marginLeft: -w / 2 }}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerEnter={() => anim === 'sleep' && !busy && play('sit', 4000)}
      >
        <Sprite id={id} anim={anim} scale={scale} flip={flip} />
        {anim === 'sleep' && <Snore />}
      </div>
    </div>
  );
}
