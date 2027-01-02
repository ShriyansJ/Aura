import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowCounterClockwise, ArrowsInSimple, Check, GearSix, MagnetStraight, Plus, SquaresFour, X } from '@phosphor-icons/react';
import { boot, fileUrl, on, run } from '../lib/bridge';
import { arrange, clampBox, settle, stretch, type Box, type Saved } from '../lib/layout';
import { editing, moduleFor, monitors, patch, putRecord, shell, useMonitor, useRecords, useSettings, wallpapers, type Row } from '../lib/store';
import { Glass } from '../theme/Glass';
import { useLook } from '../theme/useLook';
import { grow, useRegion } from '../ui/region';
import { addWidget } from '../widgets/add';
import { Options } from '../widgets/Options';
import { bare, widgets } from '../widgets/registry';

export interface WidgetRow extends Saved {
  kind: string;
  /** Monitor key. Widgets for a display that is unplugged stay saved and come back with it. */
  monitor: string;
  config: Record<string, any>;
  hidden?: boolean;
}

const SHADOW = 14;

/** First run: two edge columns, leaving the middle of the scene open. */
function starter(monitor: string, W: number, H: number): WidgetRow[] {
  const at = (kind: string, x: number, y: number, w = widgets[kind].size[0], h = widgets[kind].size[1]) => ({ kind, monitor, x: x < 0 ? W + x - w : x, y, w, h, rw: W, rh: H, config: {} });
  const list = [at('clock', 24, 24, 330), at('music', 24, 182), at('habits', 24, 404), at('weather', -24, 24, 270), at('tasks', -24, 182, 270, 200), at('focus', -24, 392, 270, 270), at('moon', -24, 672, 270)];
  return list.filter((w) => w.y + w.h <= H);
}

export default function Desktop() {
  useLook();
  const s = useSettings();
  const m = useMonitor();
  const edit = editing.use();
  const sh = shell.use();
  const all = monitors.use();
  const { rows, put, remove } = useRecords<WidgetRow>('widget');
  const seeded = useRecords<{ done: boolean }>('seeded');
  const cfg = moduleFor(s, 'desktop', m.key);

  // The work area in this window's coordinates: widgets never sit under the taskbar.
  const area = useMemo(() => ({ x: (m.work[0] - m.x) / m.scale, y: (m.work[1] - m.y) / m.scale, w: m.work[2] / m.scale, h: m.work[3] / m.scale }), [m]);

  useEffect(() => {
    if (!rows || !seeded.rows || !m.primary || seeded.rows.length) return;
    seeded.put({ id: 'seeded', done: true });
    if (!rows.length) for (const w of starter(m.key, area.w, area.h)) putRecord('widget', w);
  }, [rows, seeded.rows, m, area]);

  const mine = useMemo(() => (rows ?? []).filter((r) => r.monitor === m.key && widgets[r.kind]), [rows, m.key]);
  const boxes = useMemo(() => arrange(mine, area.w, area.h, cfg.allowOverlap), [mine, area, cfg.allowOverlap]);
  // Music widgets placed before 0.3.1 were too short for lyrics. Each display makes its own taller, once.
  useEffect(() => {
    const id = `music-room ${m.key}`;
    if (!rows || !seeded.rows?.length || seeded.rows.some((r) => r.id === id)) return;
    seeded.put({ id, done: true });
    mine.forEach((row, i) => {
      if (row.kind !== 'music' || row.h !== 172) return;
      const b = stretch(boxes[i], widgets.music.size[1], boxes.filter((_, k) => k !== i), area.h);
      if (b) putRecord('widget', { ...row, ...b, rw: area.w, rh: area.h });
    });
  }, [rows, seeded.rows, mine, boxes, m, area]);

  const shown = mine.map((row, i) => ({ row, box: boxes[i] })).filter(({ row }) => edit || !row.hidden);

  const covered = sh.covered.includes(m.id);
  const sleep = !edit && s.performance.pauseWhenCovered && covered;
  useRegion(edit ? null : shown.map(({ box: b }) => grow(area.x + b.x, area.y + b.y, b.w, b.h, SHADOW)));

  // A widget added from the settings window.
  const add = useRef((_: string) => {});
  add.current = (kind: string) => {
    addWidget(kind, m, rows ?? [], cfg);
  };
  useEffect(() => on<{ kind: string; monitor: string }>('widget:add', (e) => e.monitor === m.key && widgets[e.kind] && add.current(e.kind)), [m.key]);

  const [picked, pick] = useState<string | null>(null);
  const [library, setLibrary] = useState(false);
  const [gone, setGone] = useState<Row<WidgetRow> | null>(null);
  useEffect(() => {
    if (!edit) {
      pick(null);
      setGone(null);
      setLibrary(false);
      return;
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement).closest('input,textarea') && run('desktop_edit', { on: false });
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [edit]);

  const file = wallpapers.use()[boot.monitor!.id]?.file;
  const place = (row: Row<WidgetRow>, box: Box) => {
    const others = shown.filter((o) => o.row.id !== row.id).map((o) => o.box);
    const b = cfg.allowOverlap ? clampBox(box, area.w, area.h) : settle(box, others, area.w, area.h, cfg.snap);
    put({ ...row, ...b, rw: area.w, rh: area.h });
  };

  return (
    <div className="relative h-full overflow-hidden" onPointerDown={(e) => e.target === e.currentTarget && pick(null)}>
      {edit && (
        <div className="absolute inset-0 animate-[fade_.3s] bg-cover" style={{ backgroundImage: file && `linear-gradient(rgb(var(--tint)/.45),rgb(var(--tint)/.45)), url("${fileUrl(file)}")` }} onPointerDown={() => pick(null)}>
          <div className="absolute inset-0 opacity-50" style={{ backgroundImage: 'radial-gradient(rgb(var(--text)/.35) 1px, transparent 1px)', backgroundSize: '32px 32px', backgroundPosition: `${area.x}px ${area.y}px` }} />
        </div>
      )}
      {shown.map(({ row, box }, i) => (
        <Placed key={row.id} row={row} box={box} ox={area.x} oy={area.y} delay={i * 45} edit={edit} visible={!sleep} picked={picked === row.id} onPick={() => pick(row.id)} onPlace={(b) => place(row, b)} onChange={(c) => put({ ...row, ...c })} onRemove={() => { setGone(row); remove(row.id); }} others={all.filter((o) => o.key !== m.key)} />
      ))}
      {edit && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 z-50 flex flex-col items-center gap-3 [&>*]:pointer-events-auto">
          {library && (
            <Glass at={{ cx: m.w / m.scale / 2, bottom: 176 }} w={820} h={330} className="rise w-205 max-w-[94vw] p-4">
              <h2 className="display mb-2 text-base">Add a widget</h2>
              <div className="grid max-h-64 grid-cols-3 gap-1 overflow-auto">
                {Object.entries(widgets).map(([kind, d]) => (
                  <button key={kind} className="flex items-center gap-3 rounded-xl p-2.5 text-left hover:bg-fill2" onClick={() => add.current(kind)}>
                    <d.icon size={26} weight="duotone" className="flex-none text-accent" />
                    <span className="min-w-0"><b className="block font-[450]">{d.title}</b><span className="block text-[0.72rem] leading-snug text-dim">{d.about}</span></span>
                  </button>
                ))}
              </div>
            </Glass>
          )}
          <Glass at={{ cx: m.w / m.scale / 2, bottom: 112 }} w={620} h={56} className="rise flex items-center gap-1.5 !rounded-full p-2">
            <button className="btn" aria-expanded={library} onClick={() => { pick(null); setLibrary(!library); }}>{library ? <X /> : <Plus />} Add widget</button>
            <button className="btn" aria-pressed={cfg.allowOverlap} title="Let widgets sit on top of each other" onClick={() => patch({ desktop: { allowOverlap: !cfg.allowOverlap } })}>
              {cfg.allowOverlap ? <SquaresFour /> : <MagnetStraight />} {cfg.allowOverlap ? 'Overlap on' : 'Overlap off'}
            </button>
            {gone && <button className="btn" onClick={() => { put(gone); setGone(null); }}><ArrowCounterClockwise /> Undo remove</button>}
            <button className="btn" onClick={() => run('settings_open')}><GearSix /> Settings</button>
            <button className="btn primary" onClick={() => run('desktop_edit', { on: false })}><Check /> Done</button>
          </Glass>
        </div>
      )}
    </div>
  );
}

interface PlacedProps {
  row: Row<WidgetRow>;
  box: Box;
  ox: number;
  oy: number;
  delay: number;
  edit: boolean;
  visible: boolean;
  picked: boolean;
  others: { key: string; name: string }[];
  onPick: () => void;
  onPlace: (b: Box) => void;
  onChange: (c: Partial<WidgetRow>) => void;
  onRemove: () => void;
}

function Placed({ row, box, ox, oy, delay, edit, visible, picked, others, onPick, onPlace, onChange, onRemove }: PlacedProps) {
  const def = widgets[row.kind];
  const [live, setLive] = useState<Box | null>(null);
  const grip = useRef<{ px: number; py: number; from: Box; size: boolean } | null>(null);
  const b = live ?? box;

  const start = (size: boolean) => (e: React.PointerEvent) => {
    if (e.button) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    grip.current = { px: e.clientX, py: e.clientY, from: box, size };
    onPick();
  };
  const at = (e: React.PointerEvent): Box => {
    const g = grip.current!;
    const [dx, dy] = [e.clientX - g.px, e.clientY - g.py];
    return g.size ? { ...g.from, w: Math.max(def.min[0], g.from.w + dx), h: Math.max(def.min[1], g.from.h + dy) } : { ...g.from, x: g.from.x + dx, y: g.from.y + dy };
  };
  const move = (e: React.PointerEvent) => grip.current && setLive(at(e));
  // Uses the release point itself: on a quick flick the last move may not have rendered yet.
  const end = (e: React.PointerEvent) => {
    const g = grip.current;
    if (g && live && e.type === 'pointerup') onPlace(at(e));
    grip.current = null;
    setLive(null);
  };
  const nudge = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (!d) return;
    e.preventDefault();
    onPlace(e.shiftKey ? { ...box, w: Math.max(def.min[0], box.w + d[0]), h: Math.max(def.min[1], box.h + d[1]) } : { ...box, x: box.x + d[0], y: box.y + d[1] });
  };

  // The options open on whichever side has room.
  const side = ox + b.x + b.w + 270 > innerWidth ? 'right' : 'left';
  const low = oy + b.y > innerHeight * 0.55;
  const naked = bare(row.kind, row.config);
  const body = <def.view config={row.config} setConfig={(config) => onChange({ config })} w={b.w} h={b.h} visible={visible} />;
  return (
    <div
      className={`absolute ${live ? 'z-40' : picked ? 'z-30' : 'transition-[left,top,width,height] duration-400 ease-out'} ${edit && row.hidden ? 'opacity-40' : ''}`}
      style={{ left: ox + b.x, top: oy + b.y, width: b.w, height: b.h }}
    >
      <div className={`rise size-full transition-transform duration-300 ${live ? 'scale-[1.02]' : ''}`} style={{ animationDelay: `${delay}ms` }}>
        {naked ? <div className="size-full [text-shadow:0_2px_10px_rgb(0_0_0/.45)]">{body}</div> : <Glass at={{ left: ox + b.x, top: oy + b.y }} w={b.w} h={b.h} className="size-full"><div className="size-full overflow-hidden rounded-[inherit]">{body}</div></Glass>}
      </div>
      {edit && (
        <>
          <div tabIndex={0} role="button" aria-label={`${def.title}. Drag or use the arrow keys to move, hold Shift to resize.`} onFocus={onPick} onKeyDown={nudge} onPointerDown={start(false)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className={`absolute inset-0 cursor-move touch-none rounded-(--radius) transition-shadow ${picked ? 'shadow-[0_0_0_2px_rgb(var(--accent))]' : 'shadow-[0_0_0_1px_rgb(var(--text)/.3)] hover:shadow-[0_0_0_2px_rgb(var(--text)/.55)]'}`} />
          <button className="icon-btn sm solid absolute top-1.5 right-1.5" aria-label={`Remove ${def.title}`} onClick={onRemove}><X size={13} weight="bold" /></button>
          <div onPointerDown={start(true)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className="absolute right-1.5 bottom-1.5 grid size-5 cursor-nwse-resize touch-none place-items-center rounded-full bg-ink text-tint"><ArrowsInSimple size={12} weight="bold" className="rotate-90" /></div>
          {picked && !live && (
            <div className="absolute z-50" style={{ [side]: b.w + 12, [low ? 'bottom' : 'top']: 0 }}>
              <Glass at={{ left: side === 'left' ? ox + b.x + b.w + 12 : ox + b.x - 12 - 248, ...(low ? { bottom: innerHeight - oy - b.y - b.h } : { top: oy + b.y }) }} w={248} h={420} className="rise w-62 p-3">
                <Options kind={row.kind} config={row.config} onChange={(config) => onChange({ config })} />
                <div className="menu mt-1 !min-w-0 border-t border-line !px-0 pt-1.5">
                  <button onClick={() => onChange({ hidden: !row.hidden })}>{row.hidden ? 'Show' : 'Hide'} this widget</button>
                  {others.map((o) => <button key={o.key} onClick={() => onChange({ monitor: o.key })}>Move to {o.name}</button>)}
                </div>
              </Glass>
            </div>
          )}
        </>
      )}
    </div>
  );
}
