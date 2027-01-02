import { useCallback, useEffect, useRef, useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import { LockSimple, X } from '@phosphor-icons/react';
import sheet from '../../shared/companions.json';
import { call, report, run } from '../lib/bridge';
import { bond, total, UNLOCKS, unlocked } from '../lib/bond';
import { nameOf, slotOf, type Placed } from '../lib/cat';
import { dockHeight, dockStands, groundAt, type Ground } from '../lib/route';
import { moduleFor, shell, useEvent, useMonitor, useSettings } from '../lib/store';
import { Glass } from '../theme/Glass';
import { useLook } from '../theme/useLook';
import { useRegion, type Rect } from '../ui/region';
import { Item } from '../ui/Sprite';

const FOODS = UNLOCKS.filter((u) => slotOf(u.id) === 'food');
const TILE = 100;
const TW = FOODS.length * (TILE + 6) + 22;
const TH = 142;
/** Half of the cat's own window. It cannot stand closer to the side of the screen. */
const REACH = 130;
const GRAVITY = 3200;

interface Scene {
  /** Left and right end of the dock, and the cat's window. */
  dock: [number, number] | null;
  cat: [number, number, number, number] | null;
}
type Phase = 'choose' | 'drag' | 'fall' | 'set' | 'gone';

/** The food to choose from and the bowl on its way to the floor. Only exists while the cat is being fed. */
export default function Meal() {
  useLook();
  const s = useSettings();
  const m = useMonitor();
  const cfg = moduleFor(s, 'companion', m.key);
  const bar = moduleFor(s, 'dock', m.key);
  const sh = shell.use();
  const days = bond.use();
  const have = days && unlocked(total(days));
  const k = cfg.size;
  const [scene, setScene] = useState<Scene | null>(null);
  const [phase, setPhase] = useState<Phase>('choose');
  const [food, setFood] = useState('kibble');
  /** The middle of the bowl's lower edge, in this window. */
  const [at, setAt] = useState({ x: 0, y: 0, tilt: 0 });
  const root = useRef<HTMLDivElement>(null);
  const grab = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const frame = useRef(0);
  const inside = useRef(false);

  const look = useCallback(() => call<Scene>('meal_scene').then((v) => (setScene(v), v)), []);
  useEffect(() => {
    look().catch(report);
    return () => cancelAnimationFrame(frame.current);
  }, [look]);
  const close = () => run('meal_close');

  // Nobody wants a menu that stays for ever, or one over a game.
  useEffect(() => {
    if (phase !== 'choose') return;
    let quiet = 0;
    const t = setInterval(() => {
      quiet = inside.current ? 0 : quiet + 1;
      if (quiet >= 30) close();
    }, 1000);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'set') return;
    const t = setTimeout(close, 60_000);
    return () => clearTimeout(t);
  }, [phase]);
  const gaming = s.gaming.auto && sh.fullscreen === m.id;
  useEffect(() => {
    if (gaming) close();
  }, [gaming]);

  const [wx, wy, ww, wh] = m.work;
  const W = ww / m.scale;
  const H = wh / m.scale;
  const x = (px: number) => (px - wx) / m.scale;
  const stands = dockStands(bar, sh.covered.includes(m.id));
  const ground = (v: Scene): Ground => {
    return { floor: H, dock: stands && v.dock ? { from: x(v.dock[0]), to: x(v.dock[1]), y: H - Math.round(dockHeight(bar) * m.scale) / m.scale } : null };
  };
  /** Somewhere the cat can get to, on whole pixels so its own bowl lands on top of this one. */
  const within = (px: number) => Math.round(Math.max(REACH - 9.5 * k, Math.min(W - REACH + 9.5 * k, px)) - 7.5 * k) + 7.5 * k;

  const drop = async (what: string, from: { x: number; y: number }, to = from.x) => {
    setPhase('fall');
    // The dock may have slid away since this opened.
    const g = ground(await look());
    const end = within(to);
    const y = groundAt(g, end);
    const began = performance.now();
    const ms = Math.max(160, Math.sqrt((2 * Math.max(0, y - from.y)) / GRAVITY) * 1000);
    const step = () => {
      const t = Math.min(1, (performance.now() - began) / ms);
      setAt({ x: from.x + (end - from.x) * t, y: from.y + (y - from.y) * t * t, tilt: 0 });
      if (t < 1) return void (frame.current = requestAnimationFrame(step));
      setPhase('set');
      const px = (v: number) => wx + v * m.scale;
      const placed: Placed = { monitor: m.key, food: what, left: px(end - 7.5 * k), y: wy + y * m.scale };
      void emit('meal:placed', placed).catch(report);
    };
    step();
  };

  // The dock left from under it, or came back.
  useEffect(() => {
    if (phase === 'set' && scene && Math.abs(groundAt(ground(scene), at.x) - at.y) > 2) void drop(food, at).catch(report);
  }, [stands]);

  useEvent<Placed>('meal:placed', useCallback((p) => p.monitor !== m.key && setPhase('gone'), [m.key]));
  // The cat has the bowl now. Let it draw its own first.
  useEvent('meal:taken', useCallback(() => setTimeout(() => (setPhase('gone'), run('meal_close')), 80), []));

  const cat = scene?.cat ?? null;
  const cx = cat ? x(cat[0] + cat[2] / 2) : W / 2;
  const feet = cat ? (cat[1] + cat[3] - wy) / m.scale : H;
  const left = Math.round(Math.max(12, Math.min(W - TW - 12, cx - TW / 2)));
  // Above its head, with room for what it says.
  const top = Math.round(Math.max(12, Math.min(H - TH - 12, feet - sheet.tall * k - 52 - TH)));
  const overTray = (px: number, py: number) => px > left && px < left + TW && py > top && py < top + TH;

  const press = (e: React.PointerEvent, id: string) => {
    if (e.button || phase !== 'choose') return;
    root.current!.setPointerCapture(e.pointerId);
    grab.current = { x: e.clientX, y: e.clientY, moved: false };
    setFood(id);
    setAt({ x: e.clientX, y: e.clientY + 5 * k, tilt: 0 });
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 6) return;
    if (!g.moved) {
      g.moved = true;
      setPhase('drag');
    }
    const by = e.movementX;
    setAt((a) => ({ x: e.clientX, y: e.clientY + 5 * k, tilt: Math.max(-16, Math.min(16, a.tilt * 0.8 + by * 0.9)) }));
  };
  const up = (e: React.PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    if (!g) return;
    const from = { x: e.clientX, y: e.clientY + 5 * k };
    // A plain click puts it down a few steps from the cat.
    if (!g.moved) return void drop(food, from, cx + (cx < W / 2 ? 1 : -1) * 150).catch(report);
    if (e.type === 'pointercancel' || overTray(e.clientX, e.clientY)) return setPhase('choose');
    void drop(food, from).catch(report);
  };

  const [, , bw, bh] = sheet.things[food as keyof typeof sheet.things].box;
  const bowl: Rect = [at.x - (bw * k) / 2 - 24, at.y - bh * k - 30, bw * k + 48, bh * k + 34];
  useRegion(phase === 'gone' || !scene || gaming ? [] : phase === 'choose' ? [[left - 20, top - 16, TW + 40, TH + 40]] : phase === 'set' ? [bowl] : null);

  if (!scene || gaming || phase === 'gone') return null;
  const landing = within(at.x);
  const off = [(wx - m.x) / m.scale, (wy - m.y) / m.scale];
  return (
    <div ref={root} className={`relative h-full touch-none overflow-hidden ${phase === 'drag' ? 'cursor-grabbing' : ''}`} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {(phase === 'choose' || phase === 'drag') && (
        <div role="group" aria-label="Food" className="absolute transition-[opacity,transform] duration-200" style={{ left, top, width: TW, height: TH, opacity: phase === 'drag' ? 0.35 : 1, transform: phase === 'drag' ? 'scale(.97)' : undefined }} onPointerEnter={() => (inside.current = true)} onPointerLeave={() => (inside.current = false)}>
          <Glass at={{ left: left + off[0], top: top + off[1] }} w={TW} h={TH} className="rise size-full">
            <div className="flex h-full flex-col px-3.5 pt-2.5 pb-3">
              <div className="mb-1.5 flex items-center pl-1.5"><span className="flex-1 truncate text-[0.86rem] font-[450]">Drag one to the floor</span><button className="icon-btn sm" aria-label="Close" onClick={close}><X size={13} /></button></div>
              <div className="flex flex-1 gap-1.5">
                {FOODS.map((f) => {
                  const mine = !have || have.includes(f.id);
                  return (
                    <button key={f.id} data-food={f.id} disabled={!mine} aria-label={mine ? nameOf(f.id) : `${nameOf(f.id)}, at ${f.at.toLocaleString()} hearts`} title={mine ? undefined : `At ${f.at.toLocaleString()} hearts`} onPointerDown={(e) => mine && press(e, f.id)} className={`group relative flex flex-col items-center justify-end gap-1.5 rounded-2xl pb-2 transition-colors ${mine ? 'cursor-grab bg-fill hover:bg-fill2' : 'bg-fill/50'}`} style={{ width: TILE }}>
                      <span className={`flex flex-1 items-end transition-transform duration-200 ${mine ? 'group-hover:-translate-y-1 group-hover:scale-110' : ''} ${phase === 'drag' && food === f.id ? 'opacity-0' : ''}`}><Item id={f.id} scale={3} shade={!mine} /></span>
                      <span className={`flex max-w-full items-center gap-1 px-1 text-[0.72rem] ${mine ? '' : 'text-dim'}`}>{!mine && <LockSimple size={11} weight="fill" className="flex-none" />}<span className="truncate">{nameOf(f.id)}</span></span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Glass>
        </div>
      )}
      {phase === 'drag' && !overTray(at.x, at.y - 5 * k) && (
        <div aria-hidden data-landing className="absolute rounded-[50%] bg-accent/45 blur-[3px]" style={{ width: bw * k + 14, height: 11, left: landing - (bw * k + 14) / 2, top: Math.min(H - 11, groundAt(ground(scene), landing) - 7) }} />
      )}
      {phase !== 'choose' && (
        <div data-bowl={food} className="pointer-events-none absolute" style={{ left: at.x - (bw * k) / 2, top: at.y - (bh - 1) * k, transform: phase === 'drag' ? `rotate(${at.tilt}deg) scale(1.12)` : undefined, filter: phase === 'set' ? undefined : 'drop-shadow(0 6px 5px rgb(0 0 0 / .35))' }}>
          <div className={phase === 'set' ? 'origin-bottom animate-[plop_.42s_ease-out]' : ''}><Item id={food} scale={k} /></div>
          {phase === 'set' && [-1, -0.5, 0.5, 1].map((d) => <i key={d} className="absolute bottom-1 left-1/2 size-1.5 rounded-full bg-ink opacity-0 [animation:puff_.5s_ease-out]" style={{ '--d': `${d * (bw * k * 0.5 + 12)}px` } as React.CSSProperties} />)}
        </div>
      )}
    </div>
  );
}
