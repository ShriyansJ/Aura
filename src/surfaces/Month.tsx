import { useEffect, useState } from 'react';
import { Bell, CaretLeft, CaretRight, CheckCircle, Circle } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { COLORS, inOrder, type Plan } from '../lib/plan';
import { useRecords, useSettings } from '../lib/store';
import { addDays, clock, day, daysBetween, parseDay, startOfWeek } from '../lib/time';

const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(d);

/** The month above the dock's clock, and what is planned on the day chosen in it. */
export function Month({ now, at, edge, offset, close }: { now: Date; at: number; edge: string; offset: number; close: () => void }) {
  const { hour24 } = useSettings().general;
  const { rows, put } = useRecords<Plan>('plan');
  const today = day(now);
  const [sel, setSel] = useState(today);
  const [first, setFirst] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const turn = (n: number) => setFirst(new Date(first.getFullYear(), first.getMonth() + n, 1));
  const pick = (d: Date) => {
    setSel(day(d));
    setFirst(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  useEffect(() => {
    const k = (v: KeyboardEvent) => v.key === 'Escape' && close();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  const from = startOfWeek(first);
  const weeks = Math.ceil((daysBetween(from, new Date(first.getFullYear(), first.getMonth() + 1, 0)) + 1) / 7);
  const plans = Map.groupBy(rows ?? [], (r) => r.day);
  const list = (plans.get(sel) ?? []).toSorted(inOrder);
  const away = daysBetween(now, parseDay(sel));
  const time = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    const c = clock(new Date(2000, 0, 1, h, m), hour24);
    return `${c.h}:${c.m}${c.suffix && ` ${c.suffix}`}`;
  };
  // Beside a dock at the side there is less width, so the day goes below the month.
  const vertical = edge === 'left' || edge === 'right';
  const [W, H] = vertical ? [304, 540] : [536, 332];
  const pos = vertical ? { top: Math.max(8, Math.min(innerHeight - H - 8, at - H / 2)), [edge]: offset } : { left: Math.max(8, Math.min(innerWidth - W - 8, at - W / 2)), [edge]: offset };
  return (
    <section aria-label="Calendar" className="absolute" style={{ ...pos, width: W, height: H } as any} onPointerDown={(v) => v.stopPropagation()}>
      <div className={`rise flex size-full ${vertical ? 'flex-col' : ''} rounded-(--radius) bg-tint shadow-xl shadow-black/40`}>
        <div className={`flex flex-none flex-col p-4 ${vertical ? 'h-[19.5rem]' : 'w-[19rem]'}`}>
          <header className="flex items-center">
            <h2 className="flex-1 pl-2 text-[0.95rem]">{fmt(first, { month: 'long', year: 'numeric' })}</h2>
            {(sel !== today || first.getMonth() !== now.getMonth() || first.getFullYear() !== now.getFullYear()) && <button className="rounded-full px-2.5 py-1 text-[0.76rem] text-dim hover:bg-fill hover:text-ink" onClick={() => pick(now)}>Today</button>}
            <button className="icon-btn sm" aria-label="Previous month" onClick={() => turn(-1)}><CaretLeft size={14} /></button>
            <button className="icon-btn sm" aria-label="Next month" onClick={() => turn(1)}><CaretRight size={14} /></button>
          </header>
          <div className="num mt-1.5 grid flex-1 grid-cols-7 place-items-center text-[0.82rem]">
            {Array.from({ length: 7 }, (_, i) => <span key={i} className="text-[0.7rem] text-faint">{fmt(addDays(from, i), { weekday: 'narrow' })}</span>)}
            {Array.from({ length: weeks * 7 }, (_, i) => {
              const d = addDays(from, i);
              const key = day(d);
              const has = plans.get(key) ?? [];
              return (
                <button key={key} aria-pressed={key === sel} aria-current={key === today ? 'date' : undefined} aria-label={`${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}${has.length ? `, ${has.length} planned` : ''}`} onClick={() => pick(d)} className={`relative grid size-8.5 place-items-center rounded-full transition-colors ${key === today ? 'bg-ink font-[500] text-tint' : `hover:bg-fill ${d.getMonth() === first.getMonth() ? '' : 'opacity-40'}`} ${key === sel && key !== today ? 'bg-fill2' : ''}`}>
                  {d.getDate()}
                  {has.length > 0 && <span className="absolute bottom-0.75 flex gap-0.5">{has.slice(0, 3).map((p) => <i key={p.id} className="size-1 rounded-full" style={{ background: key === today ? 'currentColor' : COLORS[p.color] }} />)}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className={`flex min-h-0 min-w-0 flex-1 flex-col border-line p-4 ${vertical ? 'border-t' : 'border-l'}`}>
          <h3 className="text-[0.95rem]">{fmt(parseDay(sel), { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
          <p className="text-[0.76rem] text-dim">{away === 0 ? 'Today' : new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(away, 'day')}</p>
          <ul className="-mx-1.5 mt-2.5 min-h-0 flex-1 overflow-auto">
            {list.map((p) => (
              <li key={p.id} className={`flex items-start gap-2 rounded-lg px-1.5 py-1.5 ${p.done ? 'text-dim' : ''}`}>
                {p.kind === 'task' ? (
                  <button role="checkbox" aria-checked={!!p.done} aria-label={p.text} className="mt-px flex-none" style={{ color: COLORS[p.color] }} onClick={() => put({ ...p, done: !p.done })}>{p.done ? <CheckCircle size={16} weight="fill" /> : <Circle size={16} />}</button>
                ) : p.kind === 'reminder' ? <Bell size={15} weight="fill" className="mt-0.5 flex-none" style={{ color: COLORS[p.color] }} /> : <i className="mt-1.25 mr-0.5 ml-1 size-2 flex-none rounded-full" style={{ background: COLORS[p.color] }} />}
                <span className="min-w-0 flex-1"><span className={`line-clamp-2 [overflow-wrap:anywhere] ${p.done ? 'line-through' : ''}`}>{p.text || 'Untitled'}</span>{p.start && <span className="num block text-[0.72rem] text-dim">{time(p.start)}{p.end && ` to ${time(p.end)}`}</span>}</span>
              </li>
            ))}
            {rows && !list.length && <li className="px-1.5 text-dim">Nothing planned.</li>}
          </ul>
          <button className="btn mt-2 w-full" onClick={() => { run('tool_open', { id: 'planner', arg: { day: sel } }); close(); }}>Open planner</button>
        </div>
      </div>
    </section>
  );
}
