import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, ArrowSquareOut, Bell, BellZ, CaretUp, Desktop, GearSix, PencilSimple, PushPin, PushPinSlash, SpeakerHigh, WifiHigh, WifiSlash, X } from '@phosphor-icons/react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { call, fileUrl, report, run } from '../lib/bridge';
import { moduleFor, notes, patch, remote, shell, updates, useMonitor, useSettings, type Note } from '../lib/store';
import { clock, useNow } from '../lib/time';
import { Tile } from '../apps/tools';
import { Glass, type Anchor } from '../theme/Glass';
import { useLook } from '../theme/useLook';
import { useRegion, type Rect } from '../ui/region';
import { Hub } from './Hub';
import { Month } from './Month';
import { Stack, type Folded } from './Stack';

interface Item {
  id: string;
  kind: 'app' | 'path' | 'shell' | 'aura' | 'separator';
  title: string;
  target: string;
  exe?: string | null;
  aumid?: string | null;
  /** Where the icon comes from, when the target has none. */
  icon?: string;
}
interface Running {
  key: string;
  name: string;
  exe: string;
  aumid: string | null;
  /** What starts it again, when that is not simply its file. */
  home: { target: string; exe: string | null; icon: string } | null;
  windows: { hwnd: number; title: string }[];
  active: boolean;
}
const running = remote<Running[]>([], () => call('dock_running'), 'dock:running');

const icons = new Map<string, Promise<string>>();
function useIcon(target: string) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    if (!icons.has(target)) icons.set(target, call<string>('icon_for', { target }).then(fileUrl));
    icons.get(target)!.then((u) => live && set(u), () => icons.delete(target));
    return () => void (live = false);
  }, [target]);
  return src;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
function matches(i: Item, r: Running) {
  if (r.home && (same(i.target, r.home.target) || same(i.exe, r.home.exe))) return true;
  if (i.aumid && r.aumid && i.aumid.toLowerCase() === r.aumid.toLowerCase()) return true;
  if (i.exe && i.exe.toLowerCase() === r.exe.toLowerCase()) return true;
  // Updaters such as Discord's launch through a helper, so fall back to the program's own name.
  return i.kind === 'app' && plain(i.title) === plain(r.exe.split('\\').pop()!.replace(/\.exe$/i, ''));
}

interface Entry {
  id: string;
  title: string;
  target: string;
  item?: Item;
  run?: Running;
}
/** Whether a notification came from this program. Windows ids first; some programs send under a different one, so then the name. */
function sentBy(e: Entry, n: Note) {
  const app = n.app.toLowerCase();
  return [e.item?.aumid, e.run?.aumid].some((a) => a?.toLowerCase() === app) || (!!plain(n.name) && plain(n.name) === plain(e.title));
}
/** AURA's own button wears the app's logo, drawn by tools/make_logo.py. */
const AURA = <img src="/logo.png" alt="" draggable={false} className="size-full object-contain" />;

export default function Dock() {
  const look = useLook();
  const s = useSettings();
  const m = useMonitor();
  const cfg = moduleFor(s, 'dock', m.key);
  const sh = shell.use();
  const newer = updates.use().status === 'available';
  const live = running.use();
  const now = useNow('minute');
  const vertical = cfg.edge === 'left' || cfg.edge === 'right';
  const gaming = s.gaming.auto && s.gaming.hideDock && sh.fullscreen === m.id;

  const items: Item[] = cfg.items ?? [];
  const entries = useMemo(() => {
    const used = new Set<string>();
    const pinned = items.map<Entry>((item) => {
      const r = item.kind === 'app' || item.kind === 'path' ? live.find((r) => !used.has(r.key) && matches(item, r)) : undefined;
      if (r) used.add(r.key);
      return { id: item.id, title: item.title, target: item.target, item, run: r };
    });
    const loose = cfg.showRunning ? live.filter((r) => !used.has(r.key)).map<Entry>((r) => ({ id: `run:${r.key}`, title: r.name, target: r.aumid && /!/.test(r.aumid) ? `shell:AppsFolder\\${r.aumid}` : r.exe, run: r })) : [];
    // Running programs that are not pinned go before the last separator.
    const cut = pinned.findLastIndex((e) => e.item?.kind === 'separator');
    return cut < 0 ? [...pinned, ...loose] : [...pinned.slice(0, cut), ...loose, ...pinned.slice(cut)];
  }, [items, live, cfg.showRunning]);

  // Notifications still waiting, by icon. Opening a program deals with them, and so does leaving it.
  const all = notes.use();
  const waiting = useMemo(() => {
    const unread = s.notifications.enabled ? (all ?? []).filter((n) => !n.read) : [];
    return new Map(entries.map((e) => [e.id, e.item?.kind === 'separator' || e.item?.kind === 'aura' ? [] : unread.filter((n) => sentBy(e, n)).map((n) => n.id)]));
  }, [all, entries, s.notifications.enabled]);
  const front = entries.find((e) => e.run?.active)?.id;
  const was = useRef<string>(undefined);
  useEffect(() => {
    const ids = [was.current, front].flatMap((id) => (id && waiting.get(id)) || []);
    was.current = front;
    if (ids.length) run('notify_read', { ids });
  }, [front]);

  // Magnification. The loop only runs while sizes are changing.
  const list = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const frame = useRef(0);
  const sizes = useRef(new Map<string, number>());
  const animate = () => {
    // One loop at a time. Restarting it on every pointer move would lose the time between frames.
    if (frame.current) return;
    let prev = 0;
    const step = (t: number) => {
      frame.current = 0;
      const dt = prev ? Math.max(0, Math.min(40, t - prev)) : 8;
      prev = t;
      const els = [...(list.current?.querySelectorAll<HTMLElement>('[data-icon]') ?? [])];
      // Measure centres as if nothing were magnified, so the wave does not chase itself.
      const pitch = cfg.iconSize + cfg.gap;
      const box = list.current?.getBoundingClientRect();
      if (!box) return;
      const mid = vertical ? box.top + box.height / 2 : box.left + box.width / 2;
      const order = [...list.current!.children] as HTMLElement[];
      // Besides icons there are separators, 13 wide with their margins, and the clock with its neighbours.
      const width = (e: HTMLElement) => (e.dataset.icon ? pitch : (e.childElementCount ? tray : 13) + cfg.gap);
      let edge = mid - order.reduce((a, e) => a + width(e), 0) / 2;
      const centre = new Map<HTMLElement, number>();
      for (const e of order) {
        centre.set(e, edge + width(e) / 2);
        edge += width(e);
      }
      let busy = false;
      for (const e of els) {
        const d = pointer.current === null ? Infinity : Math.abs(pointer.current - centre.get(e)!);
        const reach = pitch * 2.4;
        const want = d < reach ? 1 + (cfg.magnify - 1) * Math.cos(((d / reach) * Math.PI) / 2) ** 2 : 1;
        const id = e.dataset.icon!;
        const cur = sizes.current.get(id) ?? 1;
        const next = cur + (want - cur) * (1 - Math.exp(-dt / (55 / cfg.speed)));
        const done = Math.abs(want - next) < 0.002;
        sizes.current.set(id, done ? want : next);
        e.style.setProperty('--k', String(done ? want : next));
        busy ||= !done;
      }
      if (busy) frame.current = requestAnimationFrame(step);
      // Only now is it safe to give back the room the enlarged icons used.
      else if (pointer.current === null) setHover(false);
    };
    frame.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const [hover, setHover] = useState(false);
  const [menu, setMenu] = useState<{ e: Entry; at: number; files?: Folded } | null>(null);
  /** Where the clock is along the dock, while its calendar is open. */
  /** What is open above the end of the dock, and where. */
  const [panel, setPanel] = useState<{ kind: 'month' | 'hub'; at: number } | null>(null);
  const open = !!menu || !!panel;
  const shut = () => {
    setMenu(null);
    setPanel(null);
  };
  // The dock never takes focus, so nothing says when the user has gone elsewhere, except the pointer staying away.
  useEffect(() => {
    if (!open) return;
    let t = 0;
    const root = document.documentElement;
    const gone = () => (t = window.setTimeout(shut, 1200));
    const back = () => clearTimeout(t);
    root.addEventListener('mouseleave', gone);
    root.addEventListener('mouseenter', back);
    return () => {
      back();
      root.removeEventListener('mouseleave', gone);
      root.removeEventListener('mouseenter', back);
    };
  }, [open]);
  useEffect(() => {
    if (menu && !entries.some((e) => e.id === menu.e.id)) setMenu(null);
  }, [entries, menu]);
  /** What the press that started this click closed, so clicking the same icon again only closes it. */
  const closed = useRef<string>(undefined);
  const [away, setAway] = useState(false);
  const covered = cfg.hideMaximised && sh.covered.includes(m.id);
  const hide = (cfg.autoHide || covered) && !open;
  useEffect(() => {
    if (!hide) return setAway(false);
    if (hover) return setAway(false);
    const t = setTimeout(() => setAway(true), covered ? 350 : 700);
    return () => clearTimeout(t);
  }, [hide, hover, covered]);

  // Drag to reorder.
  const [drag, setDrag] = useState<{ id: string; from: number; d: number; moved: boolean } | null>(null);
  const drop = () => {
    if (drag?.moved) {
      const steps = Math.round(drag.d / (cfg.iconSize + cfg.gap));
      const i = items.findIndex((x) => x.id === drag.id);
      const to = Math.max(0, Math.min(items.length - 1, i + steps));
      if (i >= 0 && to !== i) {
        const next = items.toSpliced(i, 1).toSpliced(to, 0, items[i]);
        patch({ dock: { items: next } });
      }
    }
    setDrag(null);
  };

  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      setDropping(p.type === 'enter' || p.type === 'over');
      if (p.type === 'drop') for (const target of p.paths) call('dock_pin', { target, title: '' }).catch(report);
    });
    return () => void off.then((f) => f());
  }, []);

  // Input region. At rest it is the dock itself; hovering adds room for enlarged icons and the label.
  const [rest, setRest] = useState<Rect | null>(null);
  const thick = cfg.iconSize + cfg.padding * 2;
  // Once the taskbar has been called back from the dock, the same button sends it away again.
  const [called, setCalled] = useState(false);
  const caret = s.general.hideTaskbar || called;
  const bell = cfg.showBell;
  const fresh = s.notifications.enabled ? (all ?? []).filter((n) => !n.read).length : 0;
  const date = new Intl.DateTimeFormat(undefined, vertical ? { day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric', month: 'short' }).format(now);
  const tray = (vertical ? (caret ? 112 : 80) : 148 + date.length * 6 + (caret ? 28 : 0)) + (bell ? 32 : 0);
  const long = entries.reduce((a, e) => a + (e.item?.kind === 'separator' ? 13 : cfg.iconSize) + cfg.gap, -cfg.gap) + cfg.padding * 2 + 8 + (cfg.showClock ? tray + cfg.gap : 0);
  useLayoutEffect(() => {
    const [W, H] = [innerWidth, innerHeight];
    const p = 12;
    const g = cfg.margin;
    setRest(
      {
        bottom: [W / 2 - long / 2 - p, H - g - thick - p, long + p * 2, thick + g + p] as Rect,
        top: [W / 2 - long / 2 - p, 0, long + p * 2, thick + g + p] as Rect,
        left: [0, H / 2 - long / 2 - p, thick + g + p, long + p * 2] as Rect,
        right: [W - g - thick - p, H / 2 - long / 2 - p, thick + g + p, long + p * 2] as Rect,
      }[cfg.edge as string] ?? null,
    );
  }, [long, thick, cfg.edge, cfg.margin, m]);
  // What the cat can stand on.
  useEffect(() => {
    const [x, , w] = m.work;
    run('dock_rest', { ends: cfg.edge === 'bottom' && !gaming ? [x + w / 2 - (long / 2) * m.scale, x + w / 2 + (long / 2) * m.scale].map(Math.round) : [0, 0] });
  }, [long, cfg.edge, gaming, m]);
  const region = useMemo((): Rect[] | null => {
    if (gaming || !rest) return [];
    if (open) return null;
    const [x, y, w, h] = rest;
    if (away) return [{ bottom: [x, y + h - 3, w, 3], top: [x, 0, w, 3], left: [0, y, 3, h], right: [x + w - 3, y, 3, h] }[cfg.edge as string] as Rect];
    if (!hover) return [rest];
    const up = cfg.iconSize * (cfg.magnify - 1) + 44;
    const side = cfg.iconSize * (cfg.magnify - 1) * 2 + 60;
    return [{ bottom: [x - side, y - up, w + side * 2, h + up], top: [x - side, y, w + side * 2, h + up], left: [x, y - side, w + up + 160, h + side * 2], right: [x - up - 160, y - side, w + up + 160, h + side * 2] }[cfg.edge as string] as Rect];
  }, [gaming, rest, open, away, hover, cfg]);
  useRegion(region);

  // Where the panel is on the monitor, for its backdrop.
  const [wx, wy, ww, wh] = m.work.map((v) => v / m.scale);
  const [mx, my, mw, mh] = [m.x, m.y, m.w, m.h].map((v) => v / m.scale);
  const at: Anchor = {
    bottom: { cx: wx - mx + ww / 2, bottom: my + mh - (wy + wh) + cfg.margin },
    top: { cx: wx - mx + ww / 2, top: wy - my + cfg.margin },
    left: { left: wx - mx + cfg.margin, cy: wy - my + wh / 2 },
    right: { right: mx + mw - (wx + ww) + cfg.margin, cy: wy - my + wh / 2 },
  }[cfg.edge as string]!;
  const along = long + cfg.iconSize * (cfg.magnify - 1) * 4 + 80;

  const spot = (e: Entry) => {
    const r = [...(list.current?.querySelectorAll<HTMLElement>('[data-icon]') ?? [])].find((i) => i.dataset.icon === e.id)?.getBoundingClientRect();
    return r ? (vertical ? r.top + r.height / 2 : r.left + r.width / 2) : 0;
  };
  const launch = (e: Entry) => {
    setBounce(e.id);
    // The dot on AURA's button promises an update, so that is what it opens.
    if (newer && e.item!.kind === 'aura' && e.target === 'settings') return run('settings_open', { page: 'general' });
    run('dock_launch', { id: e.item!.id });
  };
  const click = (e: Entry) => {
    if (drag?.moved) return;
    if (closed.current === e.id) return void (closed.current = undefined);
    const w = e.run?.windows;
    if (w?.length === 1) run('window_activate', { hwnd: w[0].hwnd });
    else if (w?.length) setMenu({ e, at: spot(e) });
    else if (e.item?.kind === 'path' && !e.item.exe && cfg.stacks)
      call<Folded | null>('stack_list', { id: e.item.id, sort: cfg.stackSort }).then((files) => (files ? setMenu({ e, at: spot(e), files }) : launch(e)), report);
    else if (e.item) launch(e);
  };
  const [bounce, setBounce] = useState<string | null>(null);
  useEffect(() => {
    if (!bounce) return;
    const t = setTimeout(() => setBounce(null), 900);
    return () => clearTimeout(t);
  }, [bounce]);

  if (gaming) return null;
  const t = clock(now, s.general.hour24);
  const slide = { bottom: 'translateY(130%)', top: 'translateY(-130%)', left: 'translateX(-130%)', right: 'translateX(130%)' }[cfg.edge as string];
  const place = { bottom: 'items-end justify-center', top: 'items-start justify-center', left: 'items-center justify-start', right: 'items-center justify-end' }[cfg.edge as string];
  const radius = Math.min(look.radius, thick / 2.4);

  const depth = (e: React.MouseEvent) => ({ bottom: innerHeight - e.clientY, top: e.clientY, left: e.clientX, right: innerWidth - e.clientX })[cfg.edge as string]!;
  /** The gap between the dock and the screen edge belongs to the dock, so a pointer thrown at the edge still lands on it. */
  const within = (e: React.MouseEvent) => {
    const r = list.current?.getBoundingClientRect();
    if (!r) return false;
    const p = vertical ? e.clientY : e.clientX;
    const icon = !!(e.target as HTMLElement).closest('[data-icon]');
    return p >= (vertical ? r.top : r.left) - 4 && p <= (vertical ? r.bottom : r.right) + 4 && (icon || depth(e) <= cfg.margin + thick);
  };
  const track = (e: React.PointerEvent) => {
    if (away) return void (depth(e) < 6 && setHover(true));
    if (!within(e)) return pointer.current !== null ? out() : undefined;
    pointer.current = vertical ? e.clientY : e.clientX;
    if (!hover) setHover(true);
    if (!open && cfg.magnify > 1) animate();
  };
  const out = () => {
    pointer.current = null;
    animate();
  };
  /** A click in that gap goes to the icon it lines up with. */
  const edgeClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button') || open || !within(e)) return;
    const p = vertical ? e.clientY : e.clientX;
    const hit = [...(list.current?.querySelectorAll<HTMLElement>('[data-icon]') ?? [])].find((i) => {
      const r = i.getBoundingClientRect();
      return p >= (vertical ? r.top : r.left) && p <= (vertical ? r.bottom : r.right);
    });
    hit?.click();
  };

  return (
    // While away, only the strip along the edge receives the pointer, and the panel is no longer under it.
    <div className={`flex h-full ${place}`} style={{ padding: cfg.margin }} onPointerMove={track} onPointerLeave={out} onClick={edgeClick} onPointerDownCapture={(v) => {
        const icon = (v.target as HTMLElement).closest<HTMLElement>('[data-icon]')?.dataset.icon;
        const own = panel && (v.target as HTMLElement).closest<HTMLElement>('[data-panel]')?.dataset.panel === panel.kind;
        closed.current = own ? panel.kind : menu?.files && !v.button && icon === menu.e.id ? icon : undefined;
      }} onPointerDown={() => open && shut()}>
      <Glass
        at={at}
        w={vertical ? thick : along}
        h={vertical ? along : thick}
        flat={!cfg.panel}
        className={`transition-[transform,opacity] duration-500 ease-out ${cfg.panel ? '' : 'dock-bare'} ${dropping ? 'ring-2 ring-accent' : ''}`}
        style={{ borderRadius: radius, transform: away ? slide : undefined, opacity: away ? 0 : 1, ...(cfg.opacity !== null && { '--g-opacity': cfg.opacity }), ...(cfg.blur !== null && { '--g-blur': `${cfg.blur}px` }) } as any}
      >
        <div>
          <div
            ref={list}
            className={`flex ${vertical ? `flex-col ${cfg.edge === 'left' ? 'items-start' : 'items-end'}` : cfg.edge === 'top' ? 'items-start' : 'items-end'}`}
            style={{ gap: cfg.gap, padding: cfg.padding, [vertical ? 'width' : 'height']: thick, [vertical ? 'paddingBlock' : 'paddingInline']: cfg.padding + 4, minWidth: vertical ? undefined : thick }}
          >
            {entries.map((e) =>
              e.item?.kind === 'separator' ? (
                <div key={e.id} className={`flex-none self-center bg-line ${vertical ? 'mx-auto my-1.5 h-px' : 'mx-1.5 w-px'}`} style={{ [vertical ? 'width' : 'height']: cfg.iconSize * 0.66 }} />
              ) : (
                <IconButton
                  key={e.id}
                  e={e}
                  size={cfg.iconSize}
                  edge={cfg.edge}
                  label={hover && !open && !drag?.moved}
                  bounce={bounce === e.id}
                  shift={drag?.id === e.id && drag.moved ? drag.d : 0}
                  onClick={() => click(e)}
                  waiting={cfg.badges && !e.run?.active ? waiting.get(e.id)!.length : 0}
                  newer={newer && e.item?.kind === 'aura' && e.target === 'settings'}
                  onMenu={() => setMenu({ e, at: spot(e) })}
                  onMiddle={() => (e.item ? run('dock_launch', { id: e.item.id }) : run('dock_launch_running', { key: e.run!.key }))}
                  onDown={(v) => e.item && setDrag({ id: e.id, from: vertical ? v.clientY : v.clientX, d: 0, moved: false })}
                  onMove={(v) => {
                    if (!drag) return;
                    const d = (vertical ? v.clientY : v.clientX) - drag.from;
                    if (drag.moved || Math.abs(d) > 7) setDrag({ ...drag, d, moved: true });
                  }}
                  onUp={() => setTimeout(drop)}
                />
              ),
            )}
            {cfg.showClock && <Tray vertical={vertical} time={`${t.h}:${t.m}`} date={date} open={panel?.kind} long={tray} bell={bell ? { count: fresh, quiet: s.notifications.quiet } : undefined} onPanel={(e, kind) => {
              if (closed.current === kind) return void (closed.current = undefined);
              const r = e.currentTarget.getBoundingClientRect();
              setPanel({ kind, at: vertical ? r.top + r.height / 2 : r.left + r.width / 2 });
            }} caret={caret ? () => { setCalled(s.general.hideTaskbar); patch({ general: { hideTaskbar: !s.general.hideTaskbar } }); } : undefined} />}
          </div>
        </div>
      </Glass>
      {panel?.kind === 'month' && <Month now={now} at={panel.at} edge={cfg.edge} offset={thick + cfg.margin + 10} close={shut} />}
      {panel?.kind === 'hub' && <Hub at={panel.at} edge={cfg.edge} offset={thick + cfg.margin + 10} close={shut} />}
      {menu?.files && <Stack key={menu.e.id} id={menu.e.item!.id} title={menu.e.title} first={menu.files} sort={cfg.stackSort} at={menu.at} edge={cfg.edge} offset={thick + cfg.margin + 10} close={() => setMenu(null)} />}
      {menu && !menu.files && <DockMenu menu={menu} edge={cfg.edge} offset={thick + cfg.margin + 10} items={items} close={() => setMenu(null)} />}
    </div>
  );
}

/** The end of the dock: what the Windows taskbar keeps beside its clock. */
function Tray({ vertical, time, date, open, long, bell, onPanel, caret }: { vertical: boolean; time: string; date: string; open?: 'month' | 'hub'; long: number; bell?: { count: number; quiet: boolean }; onPanel: (e: React.MouseEvent, kind: 'month' | 'hub') => void; caret?: () => void }) {
  const hidden = useSettings().general.hideTaskbar;
  const [net, setNet] = useState<'wifi' | 'cable' | 'off'>(navigator.onLine ? 'wifi' : 'off');
  useEffect(() => {
    const read = () => void call<{ wired: string | null; wifi: { on: boolean; names: string[] } | null }>('quick_get').then((q) => setNet(!navigator.onLine ? 'off' : q.wifi?.names.length ? 'wifi' : q.wired ? 'cable' : 'wifi'), () => {});
    read();
    addEventListener('online', read);
    addEventListener('offline', read);
    return () => {
      removeEventListener('online', read);
      removeEventListener('offline', read);
    };
  }, []);
  const quick = () => run('tool_open', { id: 'quick' });
  const Net = net === 'off' ? WifiSlash : net === 'cable' ? Desktop : WifiHigh;
  const small = 'grid h-8 w-6 flex-none place-items-center rounded-lg text-ink/75 hover:bg-fill hover:text-ink';
  return (
    <div className={`num flex flex-none items-center justify-end self-center ${vertical ? 'flex-col' : 'gap-1'}`} style={{ [vertical ? 'height' : 'width']: long }}>
      {caret && (
        <button className={small} aria-label={hidden ? 'Show the Windows taskbar' : 'Hide the Windows taskbar'} title={hidden ? 'Show the Windows taskbar and its icons' : 'Hide the Windows taskbar'} onClick={caret}>
          <CaretUp size={14} className={`transition-transform ${hidden ? '' : 'rotate-180'}`} />
        </button>
      )}
      <div className="flex flex-none">
        {!vertical && <button className={small} aria-label="Network" title="Network and quick settings" onClick={quick}><Net size={16} /></button>}
        <button className={small} aria-label="Volume" title="Volume" onClick={quick}><SpeakerHigh size={17} /></button>
      </div>
      <button data-clock data-panel="month" className={`flex items-center justify-center font-[450] whitespace-nowrap transition-colors ${open === 'month' ? 'bg-fill2' : 'bg-fill hover:bg-fill2'} ${vertical ? 'h-11 w-full flex-none flex-col rounded-xl text-[0.72rem] leading-tight' : 'h-8 rounded-full min-w-0 flex-1 gap-2 px-3'}`} aria-label={`${date}, ${time}`} aria-expanded={open === 'month'} title="Calendar" onClick={(e) => onPanel(e, 'month')}>
        {vertical ? <>{time}<span className="text-[0.62rem] font-[400] text-ink/75">{date}</span></> : <><span className="truncate font-[350] text-ink/80">{date}</span>{time}</>}
      </button>
      {bell && (
        <button data-panel="hub" aria-expanded={open === 'hub'} className={`relative grid h-8 w-7 flex-none place-items-center rounded-lg hover:bg-fill hover:text-ink ${open === 'hub' ? 'bg-fill2 text-ink' : 'text-ink/75'}`} aria-label={bell.count ? `Notifications, ${bell.count} new` : 'Notifications'} title={bell.quiet ? 'Notifications (do not disturb is on)' : 'Notifications'} onClick={(e) => onPanel(e, 'hub')}>
          {bell.quiet ? <BellZ size={17} /> : <Bell size={17} weight={bell.count ? 'fill' : 'regular'} />}
          {bell.count > 0 && <span className="absolute -top-0.25 right-0 grid h-3.75 min-w-3.75 place-items-center rounded-full bg-accent px-0.75 text-[0.6rem] leading-none font-[500] text-(--on-accent)">{bell.count > 9 ? '9+' : bell.count}</span>}
        </button>
      )}
    </div>
  );
}

interface IconProps {
  e: Entry;
  size: number;
  edge: string;
  label: boolean;
  bounce: boolean;
  shift: number;
  waiting: number;
  /** A newer AURA can be installed. */
  newer: boolean;
  onClick: () => void;
  onMenu: () => void;
  onMiddle: () => void;
  onDown: (e: React.PointerEvent) => void;
  onMove: (e: React.PointerEvent) => void;
  onUp: () => void;
}
function IconButton({ e, size, edge, label, bounce, shift, waiting, newer, onClick, onMenu, onMiddle, onDown, onMove, onUp }: IconProps) {
  const src = useIcon(e.item?.kind === 'aura' ? '' : (e.item?.icon ?? (e.item ? e.target : (e.run?.home?.icon ?? e.target))));
  const vertical = edge === 'left' || edge === 'right';
  const tip = { bottom: 'bottom-full left-1/2 mb-2 -translate-x-1/2', top: 'top-full left-1/2 mt-2 -translate-x-1/2', left: 'left-full top-1/2 ml-3 -translate-y-1/2', right: 'right-full top-1/2 mr-3 -translate-y-1/2' }[edge];
  const dot = { bottom: '-bottom-1.25 left-1/2 -translate-x-1/2', top: '-top-1.25 left-1/2 -translate-x-1/2', left: '-left-1.25 top-1/2 -translate-y-1/2', right: '-right-1.25 top-1/2 -translate-y-1/2' }[edge];
  const n = e.run?.windows.length ?? 0;
  const wide = e.run?.active ? 14 : n > 1 ? 9 : 4;
  return (
    <button
      data-icon={e.id}
      aria-label={e.title + (n ? `, ${n} open` : '') + (waiting ? `, ${waiting} new` : '') + (newer ? ', update ready' : '')}
      onClick={onClick}
      onAuxClick={(v) => v.button === 1 && onMiddle()}
      onContextMenu={onMenu}
      onPointerDown={(v) => {
        if (v.button) return;
        v.currentTarget.setPointerCapture(v.pointerId);
        onDown(v);
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      className="group relative flex-none touch-none"
      style={{ width: `calc(${size}px * var(--k, 1))`, height: `calc(${size}px * var(--k, 1))`, translate: shift ? (vertical ? `0 ${shift}px` : `${shift}px 0`) : undefined, zIndex: shift ? 5 : undefined }}
    >
      <span className={`block size-full transition-transform duration-150 group-active:scale-90 ${bounce ? 'animate-[hop_.45s_ease-out_2]' : ''}`}>
        {e.item?.kind === 'aura' ? (e.target === 'settings' ? AURA : <Tile id={e.target} />) : src ? <img src={src} alt="" draggable={false} className="size-full object-contain" /> : <span className="display grid size-full place-items-center rounded-xl bg-fill2 text-lg">{e.title[0]}</span>}
      </span>
      {newer && <i className="pointer-events-none absolute top-0 right-0 z-10 size-3 rounded-full bg-accent shadow-sm ring-2 shadow-black/40 ring-black/30" />}
      {waiting > 0 && <b className="num pointer-events-none absolute -top-1 -right-1 z-10 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-accent px-1 text-[0.66rem] font-medium text-(--on-accent) shadow-sm shadow-black/40">{waiting > 99 ? '99+' : waiting}</b>}
      {n > 0 && <i className={`absolute block rounded-full transition-all duration-300 ${dot} ${e.run!.active ? 'bg-ink' : 'bg-ink/65'}`} style={vertical ? { width: 3.5, height: wide } : { height: 3.5, width: wide }} />}
      {label && <span className={`pointer-events-none absolute z-20 rounded-lg bg-tint px-2.5 py-1 text-[0.76rem] whitespace-nowrap opacity-0 shadow-lg shadow-black/30 transition-opacity duration-150 group-hover:opacity-100 ${tip}`}>{e.title}</span>}
    </button>
  );
}

function DockMenu({ menu: { e, at }, edge, offset, items, close }: { menu: { e: Entry; at: number }; edge: string; offset: number; items: Item[]; close: () => void }) {
  const vertical = edge === 'left' || edge === 'right';
  const W = 236;
  const pos = vertical ? { top: Math.max(8, Math.min(innerHeight - 260, at - 60)), [edge]: offset } : { left: Math.max(8, Math.min(innerWidth - W - 8, at - W / 2)), [edge]: offset };
  const act = (f: () => void) => () => {
    f();
    close();
  };
  const windows = e.run?.windows ?? [];
  const bar = useSettings().general.hideTaskbar;
  useEffect(() => {
    const k = (v: KeyboardEvent) => v.key === 'Escape' && close();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  return (
    <div className="absolute" style={pos as any} onPointerDown={(v) => v.stopPropagation()}>
      <div className="menu rise max-h-64 overflow-auto rounded-(--radius) bg-tint shadow-xl shadow-black/40" style={{ width: W }}>
        {windows.map((w) => (
          <div key={w.hwnd} className="group flex items-center">
            <button className="min-w-0 flex-1" onClick={act(() => run('window_activate', { hwnd: w.hwnd }))}><span className="truncate">{w.title}</span></button>
            <button className="!w-8 flex-none justify-center opacity-60 hover:opacity-100" aria-label={`Close ${w.title}`} onClick={act(() => run('window_close', { hwnd: w.hwnd }))}><X size={13} /></button>
          </div>
        ))}
        {windows.length > 0 && <hr className="my-1 border-line" />}
        {(e.item || e.run) && <button onClick={act(() => (e.item ? run('dock_launch', { id: e.item.id }) : run('dock_launch_running', { key: e.run!.key })))}><ArrowSquareOut size={16} /> {windows.length ? 'New window' : 'Open'}</button>}
        {e.item ? (
          <button onClick={act(() => patch({ dock: { items: items.filter((i) => i.id !== e.item!.id) } }))}><PushPinSlash size={16} /> Remove from dock</button>
        ) : (
          <button onClick={act(() => run('dock_pin', { target: e.target, title: e.title }))}><PushPin size={16} /> Keep in dock</button>
        )}
        <hr className="my-1 border-line" />
        <button onClick={act(() => run('desktop_edit', { on: true }))}><PencilSimple size={16} /> Edit desktop</button>
        <button onClick={act(() => patch({ general: { hideTaskbar: !bar } }))}><AppWindow size={16} /> {bar ? 'Show' : 'Hide'} Windows taskbar</button>
        <button onClick={act(() => run('settings_open', { page: 'dock' }))}><GearSix size={16} /> Dock settings</button>
      </div>
    </div>
  );
}
