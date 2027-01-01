import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from '@phosphor-icons/react';
import { call, run } from '../lib/bridge';
import type { Plan } from '../lib/plan';
import { media, moduleFor, remote, shell, useEvent, useMonitor, useSettings, type Arrival, type Row, type Track } from '../lib/store';
import { day, parseDay } from '../lib/time';
import { Glass } from '../theme/Glass';
import { useLook } from '../theme/useLook';
import { Art } from '../ui/music';
import { AppIcon, useExpiry } from '../ui/notes';
import { useRegion } from '../ui/region';

const W = 372;
const H = 78;
const GAP = 9;
const EDGE = 14;
const MOST = 4;

/** Reminders that came due and were not dealt with yet. */
const due = remote<Row<Plan>[]>([], () => call('reminders_due'), 'remind:changed');

interface Item {
  key: string;
  plan?: Row<Plan>;
  note?: Arrival;
  track?: Track;
  leaving?: boolean;
}

export default function Toasts() {
  useLook();
  const s = useSettings();
  const m = useMonitor();
  const cfg = moduleFor(s, 'notifications', m.key);
  const gaming = s.gaming.auto && shell.use().fullscreen === m.id;
  const [items, setItems] = useState<Item[]>([]);
  const [hover, setHover] = useState(false);

  const add = useCallback((it: Item) => setItems((l) => [it, ...l.filter((x) => x.key !== it.key)].map((x, i) => (i >= MOST ? { ...x, leaving: true } : x))), []);
  const leave = useCallback((key: string) => setItems((l) => l.map((x) => (x.key === key ? { ...x, leaving: true } : x))), []);
  const gone = useCallback((key: string) => setItems((l) => l.filter((x) => x.key !== key)), []);

  const place = cfg.place;
  useEvent<Arrival>('notify:new', useCallback((n) => n.popup && place === 'corner' && add({ key: `n${n.id}`, note: n }), [add, place]));
  // Dealt with in Windows or in the list, so it should not linger here.
  useEvent<number[]>('notify:gone', useCallback((ids) => ids.forEach((id) => leave(`n${id}`)), [leave]));

  // These stay until answered, and wait while a game is on.
  const plans = due.use();
  const held = gaming && s.gaming.notifications === 'hide';
  useEffect(() => {
    if (held) return;
    plans.forEach((p) => add({ key: `p${p.id}`, plan: p }));
    setItems((l) => l.map((x) => (x.plan && !plans.some((p) => p.id === x.plan!.id) ? { ...x, leaving: true } : x)));
  }, [plans, held]);

  // The track that was playing when this page opened is not news.
  const track = media.use();
  const last = useRef<string | null>(null);
  const name = track?.playing ? `${track.title}\n${track.artist}` : null;
  useEffect(() => {
    if (!name || !track) return;
    const news = last.current !== null && last.current !== name;
    last.current = name;
    if (!news || !s.music.announce || gaming) return;
    // The cover follows the title a moment later.
    const t = setTimeout(() => add({ key: 'track', track: media.get() ?? track }), 400);
    return () => clearTimeout(t);
  }, [name]);
  useEffect(() => {
    if (!track && last.current === null) last.current = '';
  }, [track]);

  useEffect(() => run('surface_passthrough', { on: gaming }), [gaming]);

  const bottom = cfg.corner.startsWith('bottom');
  const left = cfg.corner.endsWith('left');
  const tall = items.length * (H + GAP) + EDGE + 12;
  useRegion(items.length ? [[0, bottom ? innerHeight - tall : 0, innerWidth, tall]] : []);

  // This window sits in a corner of the work area, and the glass needs its place on the whole monitor.
  const [mw, mh] = [m.w / m.scale, m.h / m.scale];
  const topEdge = (m.work[1] - m.y) / m.scale;
  const bottomEdge = mh - topEdge - m.work[3] / m.scale;
  const leftEdge = (m.work[0] - m.x) / m.scale;
  const rightEdge = mw - leftEdge - m.work[2] / m.scale;
  return (
    <div onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} role="log" aria-label="Notifications">
      {items.map((it, i) => {
        const y = EDGE + i * (H + GAP);
        return (
          <Card
            key={it.key}
            it={it}
            ms={it.plan || (it.note?.priority && !gaming) ? null : cfg.seconds * 1000}
            paused={hover && !gaming}
            onLeave={() => leave(it.key)}
            onGone={() => gone(it.key)}
            from={left ? -1 : 1}
            style={{ [left ? 'left' : 'right']: EDGE, [bottom ? 'bottom' : 'top']: y }}
            at={{ ...(left ? { left: leftEdge + EDGE } : { right: rightEdge + EDGE }), ...(bottom ? { bottom: bottomEdge + y } : { top: topEdge + y }) }}
          />
        );
      })}
    </div>
  );
}

function Card({ it, ms, paused, onLeave, onGone, from, style, at }: { it: Item; ms: number | null; paused: boolean; onLeave: () => void; onGone: () => void; from: number; style: React.CSSProperties; at: any }) {
  useExpiry(ms, paused, onLeave);
  const [inside, setInside] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setInside(true), 30);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!it.leaving) return;
    const t = setTimeout(onGone, 260);
    return () => clearTimeout(t);
  }, [it.leaving]);
  const here = inside && !it.leaving;
  const n = it.note;
  if (it.plan) return <div className="absolute" style={{ ...style, width: W, height: H, transform: here ? 'none' : `translateX(${from * 60}px)`, opacity: here ? 1 : 0, transition: 'transform .5s var(--ease-spring), opacity .2s, top .32s var(--ease-out), bottom .32s var(--ease-out)' }}><Glass at={at} w={W} h={H} className="size-full"><PlanCard p={it.plan} /></Glass></div>;
  const open = () => {
    if (n && n.id > 0) run('notify_open', { id: n.id });
    onLeave();
  };
  return (
    <div
      className="absolute"
      style={{ ...style, width: W, height: H, transform: here ? 'none' : `translateX(${from * 60}px)`, opacity: here ? 1 : 0, transition: it.leaving ? 'transform .24s ease-in, opacity .2s, top .32s var(--ease-out), bottom .32s var(--ease-out)' : 'transform .6s var(--ease-spring), opacity .2s, top .32s var(--ease-out), bottom .32s var(--ease-out)' }}
    >
      <Glass at={at} w={W} h={H} className="group size-full">
        <button className="flex size-full items-center gap-3 rounded-[inherit] px-3.5 text-left" onClick={open} aria-label={n ? `Open ${n.name}` : 'Close'}>
          {n ? <AppIcon icon={n.icon} name={n.name} size={38} /> : <Art track={it.track ?? null} className="size-13 rounded-lg" />}
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="truncate text-[0.88rem] font-[450]">{n ? n.title : it.track?.title}</span>
              {n && <span className="ml-auto flex-none pr-5 text-[0.7rem] text-dim">{n.name}</span>}
            </span>
            <span className="line-clamp-2 text-[0.78rem] leading-snug break-words text-dim">{n ? n.body || 'Preview hidden' : it.track?.artist}</span>
          </span>
        </button>
        <button
          className="icon-btn sm absolute top-1.5 right-1.5"
          aria-label="Dismiss"
          onClick={() => {
            if (n && n.id > 0) run('notify_read', { ids: [n.id] });
            onLeave();
          }}
        >
          <X size={12} />
        </button>
      </Glass>
    </div>
  );
}

function PlanCard({ p }: { p: Row<Plan> }) {
  const done = (minutes?: number) => run('reminder_done', { id: p.id, minutes });
  const late = Date.now() - (p.remindAt ?? 0) > 10 * 60_000;
  return (
    <div className="flex size-full items-center gap-3 px-3.5" role="alert">
      <span className="grid size-10 flex-none place-items-center rounded-full bg-accent text-(--on-accent)"><Bell size={20} weight="fill" /></span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[0.88rem] leading-snug font-[450]">{p.text}</span>
        <span className="num text-[0.76rem] text-dim">{late ? 'Missed, ' : ''}{p.start ?? (p.day === day() ? 'Today' : new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDay(p.day)))}</span>
      </span>
      <span className="flex flex-none gap-1.5">
        <button className="btn !px-3 !py-1.5" title="Remind me again in ten minutes" onClick={() => done(10)}>Later</button>
        <button className="btn primary !px-3 !py-1.5" onClick={() => done()}>Done</button>
      </span>
    </div>
  );
}
