import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { Bell, CaretLeft, CaretRight, CheckCircle, Circle, ImageSquare, Plus, Trash, X } from '@phosphor-icons/react';
import { boot, fileUrl, report } from '../lib/bridge';
import { gather, IMAGE_TYPES, importPaths } from '../lib/pics';
import { CATEGORIES, COLORS, inOrder, moved, timed, type Plan } from '../lib/plan';
import { putRecord, useEvent, useRecords, type Row } from '../lib/store';
import { addDays, day, parseDay, startOfWeek, useNow } from '../lib/time';
import { Editable, Segmented } from '../ui/controls';
import { Frame, useUndo } from '../ui/Frame';

type R = Row<Plan>;
const fmt = (o: Intl.DateTimeFormatOptions) => (d: Date) => new Intl.DateTimeFormat(undefined, o).format(d);
const weekday = fmt({ weekday: 'short' });
const reminders = [[null, 'No reminder'], [0, 'At the time'], [5, '5 minutes before'], [10, '10 minutes before'], [30, '30 minutes before'], [60, 'An hour before'], [1440, 'A day before']] as const;

function useCategories() {
  const { rows } = useRecords<{ name: string }>('category');
  return {
    names: CATEGORIES.map((n, i) => rows?.find((r) => r.id === `category-${i}`)?.name ?? n),
    rename: (i: number, name: string) => putRecord('category', { id: `category-${i}`, name }),
  };
}

export default function Planner() {
  const today = day(useNow('minute'));
  const [first, setFirst] = useState(() => startOfWeek(boot.arg?.day ? parseDay(boot.arg.day) : new Date()));
  useEvent<{ day?: string } | null>('app:arg', useCallback((a) => a?.day && setFirst(startOfWeek(parseDay(a.day))), []));
  const { rows, put, remove } = useRecords<Plan>('plan');
  const cats = useCategories();
  const [edit, setEdit] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Plan | null>(null);
  const [only, setOnly] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ p: R; x: number; y: number; dx: number; dy: number; w: number; over: string | null } | null>(null);
  const press = useRef<{ p: R; x: number; y: number; dx: number; dy: number; w: number } | null>(null);
  const undo = useUndo();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(first, i)), [first]);
  const keys = days.map(day);
  const week = (rows ?? []).filter((r) => keys.includes(r.day) && (only === null || r.color === only));
  const tasks = week.filter((r) => r.kind === 'task');
  const last = days[6];
  const title = `${fmt({ day: 'numeric', ...(first.getMonth() !== last.getMonth() && { month: 'short' }) })(first)} to ${fmt({ day: 'numeric', month: 'long', year: 'numeric' })(last)}`;

  const del = (p: R) => {
    remove(p.id);
    setEdit(null);
    undo.offer('Deleted.', () => put(p));
  };
  const add = (d: string) => {
    setEdit(null);
    setFresh({ day: d, text: '', color: only ?? 0, kind: 'event' });
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const s = press.current;
      if (!s || (!drag && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6)) return;
      const over = (document.elementsFromPoint(e.clientX, e.clientY).find((n) => (n as HTMLElement).dataset?.day) as HTMLElement | undefined)?.dataset.day ?? null;
      setDrag({ ...s, x: e.clientX, y: e.clientY, over });
    };
    const up = () => {
      const s = press.current;
      press.current = null;
      if (!s) return;
      if (!drag) return void (setFresh(null), setEdit(s.p.id));
      if (drag.over && drag.over !== s.p.day) put(moved(s.p, drag.over));
      setDrag(null);
    };
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') setFirst((f) => addDays(f, -7));
      if (e.key === 'ArrowRight') setFirst((f) => addDays(f, 7));
      if (e.key === 'n') add(keys.includes(today) ? today : keys[0]);
      if (e.key === 'Escape') (setEdit(null), setFresh(null));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('keydown', k);
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('keydown', k);
    };
  });
  const current = rows?.find((r) => r.id === edit);
  return (
    <Frame title="Planner">
      <div className="flex h-full flex-col">
        <header className="flex flex-none flex-wrap items-center gap-x-5 gap-y-2 px-5 pt-1 pb-4">
          <h2 className="display text-[1.7rem] leading-none font-[300]">{title}</h2>
          <div className="flex items-center gap-0.5">
            <button className="icon-btn" aria-label="Previous week" onClick={() => setFirst(addDays(first, -7))}><CaretLeft size={17} /></button>
            <button className="btn" disabled={keys.includes(today)} onClick={() => setFirst(startOfWeek(new Date()))}>This week</button>
            <button className="icon-btn" aria-label="Next week" onClick={() => setFirst(addDays(first, 7))}><CaretRight size={17} /></button>
          </div>
          {tasks.length > 0 && <span className="num text-dim">{tasks.filter((t) => t.done).length} of {tasks.length} tasks done</span>}
          <div className="ml-auto flex gap-1" role="group" aria-label="Show one category">
            {COLORS.map((c, i) => <button key={i} aria-pressed={only === i} title={cats.names[i]} aria-label={`Only ${cats.names[i]}`} onClick={() => setOnly(only === i ? null : i)} className={`flex items-center gap-1.5 rounded-full px-2 py-1 text-[0.74rem] transition-colors hover:bg-fill ${only === i ? 'bg-fill2' : only === null ? 'text-dim' : 'text-faint'}`}><i className="size-2.5 rounded-full" style={{ background: c }} />{cats.names[i]}</button>)}
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="grid min-w-0 flex-1 grid-cols-7 border-t border-line">
            {days.map((d) => {
              const key = day(d);
              const list = week.filter((r) => r.day === key).sort(inOrder);
              const now = key === today;
              return (
                <section key={key} data-day={key} aria-label={fmt({ weekday: 'long', day: 'numeric', month: 'long' })(d)} className={`group/day flex min-h-0 min-w-0 flex-col border-r border-line transition-colors last:border-0 ${drag?.over === key ? 'bg-fill' : now ? 'bg-[rgb(var(--accent)/.07)]' : ''}`}>
                  <div className="flex flex-none items-center justify-between px-2.5 pt-2.5 pb-2">
                    <span className="flex items-baseline gap-1.5"><span className={`num display text-[1.3rem] leading-none ${now ? 'text-accent' : key < today ? 'text-dim' : ''}`}>{d.getDate()}</span><span className="text-[0.76rem] text-dim">{weekday(d)}</span></span>
                    <button className="icon-btn sm opacity-50 group-hover/day:opacity-100" aria-label={`Add on ${weekday(d)} ${d.getDate()}`} onClick={() => add(key)}><Plus size={14} /></button>
                  </div>
                  <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-1.5 pb-3" onDoubleClick={(e) => e.target === e.currentTarget && add(key)}>
                    {list.map((p) => (
                      <Card key={p.id} p={p} on={edit === p.id} ghost={drag?.p.id === p.id}
                        onDown={(e) => {
                          if (e.button || (e.target as HTMLElement).closest('[role=checkbox]')) return;
                          const r = e.currentTarget.getBoundingClientRect();
                          press.current = { p, x: e.clientX, y: e.clientY, dx: e.clientX - r.x, dy: e.clientY - r.y, w: r.width };
                        }}
                        onOpen={() => { setFresh(null); setEdit(p.id); }}
                        onDone={() => put({ ...p, done: !p.done })}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
          {(current || fresh) && (
            <Editor
              key={current?.id ?? `new-${fresh!.day}`}
              p={current ?? fresh!}
              names={cats.names}
              rename={cats.rename}
              save={(p) => {
                if (current) put(p as R);
                else if (p.text.trim()) {
                  setEdit(put(p));
                  setFresh(null);
                } else setFresh(p);
              }}
              remove={current ? () => del(current) : undefined}
              close={() => { setEdit(null); setFresh(null); }}
            />
          )}
        </div>
      </div>
      {drag && <div className="pointer-events-none fixed z-40 rotate-2 rounded-xl bg-tint shadow-2xl shadow-black/50" style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}><Card p={drag.p} on ghost={false} onDown={() => {}} onOpen={() => {}} onDone={() => {}} /></div>}
      {undo.bar}
    </Frame>
  );
}

function Card({ p, on, ghost, onDown, onOpen, onDone }: { p: R; on: boolean; ghost: boolean; onDown: (e: React.PointerEvent<HTMLElement>) => void; onOpen: () => void; onDone: () => void }) {
  const c = COLORS[p.color] ?? COLORS[0];
  return (
    <article
      tabIndex={0}
      aria-label={p.text}
      onPointerDown={onDown}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen()}
      className={`touch-none overflow-hidden rounded-xl transition-[filter,opacity] hover:brightness-115 ${ghost ? 'opacity-30' : ''}`}
      style={{ background: `color-mix(in oklab, ${c} ${on ? 38 : 22}%, rgb(var(--tint)))` }}
    >
      {p.pic && <img src={fileUrl(p.pic.thumb)} alt="" draggable={false} className={`max-h-28 w-full object-cover ${p.done ? 'opacity-50' : ''}`} />}
      <div className="flex gap-1.5 px-2 py-1.5">
        {p.kind === 'task' && <button role="checkbox" aria-checked={!!p.done} aria-label={`${p.text} done`} className="mt-px flex-none self-start" onClick={onDone}>{p.done ? <CheckCircle size={16} weight="fill" style={{ color: c }} /> : <Circle size={16} />}</button>}
        <div className="min-w-0 flex-1 leading-snug">
          {(p.start || p.kind === 'reminder') && <div className="num flex items-center gap-1 text-[0.7rem] text-dim">{p.start}{p.end && ` to ${p.end}`}{p.remind != null && <Bell size={11} weight="fill" aria-label="Has a reminder" />}</div>}
          <div className={`text-[0.8rem] [overflow-wrap:anywhere] ${p.done ? 'text-faint line-through' : ''}`}>{p.text}</div>
          {p.note && <div className="line-clamp-2 text-[0.72rem] text-dim">{p.note}</div>}
        </div>
      </div>
    </article>
  );
}

function Editor({ p, names, rename, save, remove, close }: { p: Plan | R; names: string[]; rename: (i: number, n: string) => void; save: (p: Plan | R) => void; remove?: () => void; close: () => void }) {
  const kind = p.kind ?? 'event';
  const set = (c: Partial<Plan>) => {
    const n = timed({ ...p, ...c });
    // An end before the start means the start moved past it.
    if (n.start && n.end && n.end <= n.start) n.end = undefined;
    save(n);
  };
  const addPic = (work: Promise<any[]>) => void work.then((l) => l[0] && set({ pic: { file: l[0].file, thumb: l[0].thumb, w: l[0].w, h: l[0].h } }), report);
  const row = 'grid grid-cols-[4.6rem_1fr] items-center gap-2';
  return (
    <aside aria-label="Edit" className="flex w-74 flex-none flex-col gap-3.5 overflow-auto border-t border-l border-line p-4" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addPic(gather(e.dataTransfer).then((g) => g.pics)); }}>
      <div className="flex items-center justify-between">
        <Segmented label="Kind" value={kind} options={[{ id: 'event', name: 'Event' }, { id: 'task', name: 'Task' }, { id: 'reminder', name: 'Reminder' }]} onChange={(k) => set({ kind: k, ...(k === 'reminder' && p.remind == null && { remind: 0, start: p.start ?? '09:00' }) })} />
        <button className="icon-btn sm" aria-label="Close" onClick={close}><X size={15} /></button>
      </div>
      <Title key={`${'id' in p ? p.id : 'new'}`} value={p.text} commit={(text) => set({ text })} fresh={!remove} />
      <label className={row}><span className="text-dim">Day</span><input type="date" className="field scheme-dark" value={p.day} onChange={(e) => e.target.value && set({ day: day(parseDay(e.target.value)) })} /></label>
      <div className={row}>
        <span className="text-dim">Time</span>
        <div className="flex items-center gap-1.5">
          <input type="time" aria-label="Starts" className="field !px-2 scheme-dark" value={p.start ?? ''} onChange={(e) => set({ start: e.target.value || undefined, ...(!e.target.value && { end: undefined }) })} />
          {kind === 'event' && <><span className="text-dim">to</span><input type="time" aria-label="Ends" disabled={!p.start} className="field !px-2 scheme-dark disabled:opacity-40" value={p.end ?? ''} onChange={(e) => set({ end: e.target.value || undefined })} /></>}
        </div>
      </div>
      <label className={row}><span className="text-dim">Remind</span>
        <select className="field" value={p.remind == null ? '' : String(p.remind)} onChange={(e) => set({ remind: e.target.value === '' ? null : Number(e.target.value) })}>
          {reminders.map(([v, n]) => <option key={n} value={v ?? ''} className="bg-tint">{n}</option>)}
        </select>
      </label>
      {p.remind != null && !p.start && <p className="-mt-2 text-[0.74rem] text-dim">Without a time, this counts from 09:00.</p>}
      <div>
        <div className="mb-1.5 flex gap-1.5">{COLORS.map((c, i) => <button key={i} aria-label={names[i]} aria-pressed={p.color === i} title={names[i]} onClick={() => set({ color: i })} className={`size-7 rounded-full transition-transform hover:scale-110 ${p.color === i ? 'shadow-[0_0_0_2px_rgb(var(--tint)),0_0_0_4px_rgb(var(--text))]' : ''}`} style={{ background: c }} />)}</div>
        <Editable label="Category name" value={names[p.color]} onCommit={(n) => n.trim() && rename(p.color, n.trim())} className="field" />
      </div>
      <Editable area label="Notes" placeholder="Notes" value={p.note ?? ''} onCommit={(note) => set({ note })} className="field min-h-20" />
      {p.pic ? (
        <div className="group relative"><img src={fileUrl(p.pic.thumb)} alt="" draggable={false} className="max-h-44 w-full rounded-xl object-cover" /><button className="icon-btn sm absolute top-1.5 right-1.5 !bg-tint" aria-label="Remove picture" onClick={() => set({ pic: undefined })}><X size={13} /></button></div>
      ) : (
        <button className="btn !rounded-xl" onClick={() => void open({ filters: [{ name: 'Pictures', extensions: IMAGE_TYPES }] }).then((f) => { if (f) addPic(importPaths([f])); }, report)}><ImageSquare size={17} /> Add a picture</button>
      )}
      {remove && <button className="btn mt-auto !rounded-xl" onClick={remove}><Trash size={16} /> Delete</button>}
    </aside>
  );
}

function Title({ value, commit, fresh }: { value: string; commit: (t: string) => void; fresh: boolean }) {
  const [v, set] = useState(value);
  return <input autoFocus={fresh} aria-label="Title" placeholder="What is happening?" spellCheck={false} className="field !py-2 text-[1rem]" value={v} onChange={(e) => set(e.target.value)} onBlur={() => v.trim() && v !== value && commit(v.trim())} onKeyDown={(e) => e.key === 'Enter' && v.trim() && commit(v.trim())} />;
}
