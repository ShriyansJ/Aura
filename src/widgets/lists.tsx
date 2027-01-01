import { useMemo, useState } from 'react';
import { ArrowsOutSimple, CalendarDots, CheckCircle, Circle, Drop, Heart, Minus, NotePencil, Plus, X } from '@phosphor-icons/react';
import { addLog, removeLog, useLog, useRecords, type Row } from '../lib/store';
import { COLORS, inOrder, type Plan } from '../lib/plan';
import { addDays, day, startOfWeek, useNow } from '../lib/time';
import { run } from '../lib/bridge';
import { Adder, Editable } from '../ui/controls';
import { Head } from './parts';
import type { WidgetProps } from './registry';

interface Task {
  text: string;
  done: boolean;
}
export function Tasks(_: WidgetProps) {
  const { rows, put, remove } = useRecords<Task>('task');
  const [adding, setAdding] = useState(false);
  if (!rows) return null;
  const left = rows.filter((r) => !r.done).length;
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={CheckCircle} title="Tasks">
        {rows.some((r) => r.done) && <button className="rounded-full px-2 hover:bg-fill" onClick={() => rows.filter((r) => r.done).forEach((r) => remove(r.id))}>Clear done</button>}
        <button className="icon-btn sm" aria-label="Add task" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus size={16} className={`transition-transform ${adding ? 'rotate-45' : ''}`} /></button>
      </Head>
      {(adding || !rows.length) && <div className="py-1.5"><Adder autoFocus={adding} placeholder="Add a task" onAdd={(text) => put({ text, done: false })} /></div>}
      <ul className="-mx-1.5 min-h-0 flex-1 overflow-auto">
        {[...rows].sort((a, b) => Number(a.done) - Number(b.done)).map((r) => (
          <li key={r.id} className="group flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-fill">
            <button role="checkbox" aria-checked={r.done} aria-label={r.text} onClick={() => put({ ...r, done: !r.done })} className="flex-none">
              {r.done ? <CheckCircle size={19} weight="fill" className="text-accent" /> : <Circle size={19} className="text-dim" />}
            </button>
            <Editable label="Task" value={r.text} onCommit={(text) => (text.trim() ? put({ ...r, text: text.trim() }) : remove(r.id))} className={`flex-1 truncate ${r.done ? 'text-faint line-through' : ''}`} />
            <button className="icon-btn sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Delete ${r.text}`} onClick={() => remove(r.id)}><X size={13} /></button>
          </li>
        ))}
      </ul>
      {rows.length > 0 && left === 0 && <p className="pb-0.5 text-center text-[0.76rem] text-dim">All done</p>}
    </div>
  );
}

export function Habits({ config, setConfig }: WidgetProps) {
  const now = useNow('minute');
  const { rows, put, remove } = useRecords<{ name: string }>('habit');
  const [adding, setAdding] = useState(false);
  const week = startOfWeek(now);
  const days = Array.from({ length: 7 }, (_, i) => day(addDays(week, i)));
  const from = day(addDays(week, -21));
  const log = useLog('habit', from, days[6]);
  const today = day(now);
  const mark = useMemo(() => new Map(log.map((l) => [`${l.ref}|${l.day}`, l.id])), [log]);
  if (!rows) return null;
  const toggle = (id: string, d: string) => {
    const hit = mark.get(`${id}|${d}`);
    if (hit) removeLog('habit', hit);
    else addLog('habit', d, id);
  };
  const doneToday = rows.filter((r) => mark.has(`${r.id}|${today}`)).length;
  const history = config.history;
  const shown = history ? Array.from({ length: 28 }, (_, i) => day(addDays(week, i - 21))) : days;
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={Heart} title={history ? 'Last four weeks' : 'Habits'}>
        {rows.length > 0 && <button className="num rounded-full px-2 hover:bg-fill" title="Switch between this week and the last four" onClick={() => setConfig({ ...config, history: !history })}>{doneToday} / {rows.length} today</button>}
        <button className="icon-btn sm" aria-label="Add habit" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus size={16} className={`transition-transform ${adding ? 'rotate-45' : ''}`} /></button>
      </Head>
      {(adding || !rows.length) && <div className="py-1.5"><Adder autoFocus={adding} placeholder="Name a daily habit" onAdd={(name) => put({ name })} /></div>}
      {!rows.length && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {['Read', 'Move', 'Stretch', 'Early night'].map((name) => <button key={name} className="btn !min-h-7 !px-3 text-[0.78rem]" onClick={() => put({ name })}><Plus size={12} /> {name}</button>)}
        </div>
      )}
      {!history && rows.length > 0 && (
        <div className="num flex gap-1.25 self-end pr-6 text-[0.66rem] text-faint">
          {days.map((d, i) => <span key={d} className={`w-4.5 text-center ${d === today ? 'text-accent' : ''}`}>{new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(addDays(week, i))}</span>)}
        </div>
      )}
      <ul className="-mr-1 min-h-0 flex-1 overflow-auto">
        {rows.map((r) => {
          const on = mark.has(`${r.id}|${today}`);
          return (
            <li key={r.id} className="group flex h-7.5 items-center gap-2">
              <button aria-pressed={on} aria-label={`${r.name} today`} onClick={() => toggle(r.id, today)} className="transition-transform active:scale-80">
                <Heart size={18} weight={on ? 'fill' : 'regular'} className={on ? 'text-accent' : 'text-dim'} />
              </button>
              <Editable label="Habit name" value={r.name} onCommit={(name) => name.trim() && put({ ...r, name: name.trim() })} className="w-0 flex-1 truncate" />
              <div className={`flex flex-none items-center ${history ? 'gap-0.5' : 'gap-1.25'}`}>
                {shown.map((d) => {
                  const hit = mark.has(`${r.id}|${d}`);
                  return (
                    <button
                      key={d}
                      disabled={d > today || history}
                      aria-pressed={hit}
                      aria-label={`${r.name}, ${d}`}
                      onClick={() => toggle(r.id, d)}
                      className={`grid place-items-center ${history ? 'h-4 w-1.25' : 'size-4.5'}`}
                    >
                      <i className={`block transition-all ${history ? 'h-3.5 w-1 rounded-xs' : 'size-3 rounded-full'} ${hit ? 'scale-110 bg-accent' : d > today ? 'bg-fill' : 'bg-fill2 hover:bg-faint'}`} />
                    </button>
                  );
                })}
              </div>
              <button className="w-4 flex-none opacity-0 group-hover:opacity-70 focus-visible:opacity-100" aria-label={`Delete ${r.name}`} onClick={() => remove(r.id)}><X size={12} /></button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Water({ config, w, h }: WidgetProps) {
  const today = day(useNow('minute'));
  const log = useLog('water', today, today);
  const goal = Math.max(1, Math.min(20, config.goal ?? 8));
  const n = log.length;
  const fill = Math.min(1, n / goal);
  const size = Math.min(w - 60, h - 110);
  const top = 92 - fill * 84;
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={Drop} title="Water"><span className="num">{n} / {goal}</span></Head>
      <div className="grid flex-1 place-items-center">
        <svg viewBox="0 0 100 100" style={{ height: size }} role="img" aria-label={`${n} of ${goal} glasses`}>
          <defs><clipPath id="heart"><path d="M50 92C20 70 6 52 6 32 6 17 17 8 29 8c9 0 17 5 21 13C54 13 62 8 71 8c12 0 23 9 23 24 0 20-14 38-44 60Z" /></clipPath></defs>
          <g clipPath="url(#heart)">
            <rect width="100" height="100" className="fill-fill" />
            <g style={{ transform: `translateY(${top}px)`, transition: 'transform .9s var(--ease-out)' }}>
              <path d="M-100 4q12.500-8 25 0t25 0t25 0t25 0t25 0t25 0t25 0t25 0V110H-100Z" className="fill-accent" opacity=".45"><animateTransform attributeName="transform" type="translate" from="0" to="50" dur="4s" repeatCount={n ? '3' : '0'} /></path>
              <path d="M-100 6q12.500 7 25 0t25 0t25 0t25 0t25 0t25 0t25 0t25 0V110H-100Z" className="fill-accent" />
            </g>
          </g>
          <path d="M50 92C20 70 6 52 6 32 6 17 17 8 29 8c9 0 17 5 21 13C54 13 62 8 71 8c12 0 23 9 23 24 0 20-14 38-44 60Z" fill="none" className="stroke-accent" strokeWidth="2.500" />
        </svg>
      </div>
      <div className="flex items-center justify-center gap-2">
        <button className="icon-btn" aria-label="Remove a glass" disabled={!n} onClick={() => removeLog('water', log[n - 1].id)}><Minus size={16} /></button>
        <button className="btn primary" onClick={() => addLog('water', today, 'glass')}><Plus size={15} /> Glass</button>
      </div>
    </div>
  );
}

export function Planner(_: WidgetProps) {
  const now = useNow('minute');
  const { rows, put, remove } = useRecords<Plan>('plan');
  const [adding, setAdding] = useState<string | null>(null);
  const week = startOfWeek(now);
  const today = day(now);
  if (!rows) return null;
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={CalendarDots} title="This week">
        <button className="icon-btn sm" aria-label="Open the planner" title="Open the planner" onClick={() => run('tool_open', { id: 'planner' })}><ArrowsOutSimple size={15} /></button>
        <button className="icon-btn sm" aria-label="Plan something today" onClick={() => setAdding(today)}><Plus size={16} /></button>
      </Head>
      <div className="mt-1 min-h-0 flex-1 overflow-auto">
        {Array.from({ length: 7 }, (_, i) => {
          const d = addDays(week, i);
          const key = day(d);
          const list = rows.filter((r) => r.day === key).sort(inOrder);
          return (
            <section key={key} className="group/day flex min-h-8 items-start gap-2.5 border-t border-line py-1 first:border-0">
              <button
                className={`num mt-px w-14 flex-none rounded-md px-1.5 py-0.5 text-left text-[0.76rem] ${key === today ? 'bg-accent text-(--on-accent)' : 'bg-fill text-dim hover:bg-fill2'}`}
                title="Add to this day"
                onClick={() => setAdding(adding === key ? null : key)}
              >
                {new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(d)} {d.getDate()}
              </button>
              <div className="min-w-0 flex-1">
                {list.map((r: Row<Plan>) => (
                  <div key={r.id} className="group flex h-6 items-center gap-2">
                    <button aria-label="Change category colour" onClick={() => put({ ...r, color: (r.color + 1) % COLORS.length })} className="h-4 w-1 flex-none rounded-full transition-[width] hover:w-2" style={{ background: COLORS[r.color] }} />
                    {r.start && <span className="num flex-none text-[0.72rem] text-dim">{r.start}</span>}
                    <Editable label="Plan" value={r.text} onCommit={(text) => (text.trim() ? put({ ...r, text: text.trim() }) : remove(r.id))} className={`w-0 flex-1 truncate ${r.done ? 'text-faint line-through' : ''}`} />
                    <button className="opacity-0 group-hover:opacity-70 focus-visible:opacity-100" aria-label={`Delete ${r.text}`} onClick={() => remove(r.id)}><X size={12} /></button>
                  </div>
                ))}
                {adding === key ? (
                  <Adder autoFocus placeholder="Add a plan" onAdd={(text) => put({ day: key, text, color: list.length % COLORS.length })} />
                ) : (
                  !list.length && <button className="h-6 text-[0.76rem] text-faint opacity-0 group-hover/day:opacity-100" onClick={() => setAdding(key)}>Add</button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function Notes({ config, setConfig }: WidgetProps) {
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <div className="flex items-center gap-2">
        <NotePencil size={18} weight="duotone" className="flex-none text-accent" />
        <Editable label="Note title" placeholder="Note" value={config.title ?? ''} onCommit={(title) => setConfig({ ...config, title })} className="display w-full text-[0.95rem]" />
      </div>
      <Editable area label="Note" placeholder="Write something" value={config.text ?? ''} onCommit={(text) => setConfig({ ...config, text })} className="mt-1.5 w-full flex-1 overflow-auto leading-relaxed" />
    </div>
  );
}
