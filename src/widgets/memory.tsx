import { useState } from 'react';
import { ArrowsOutSimple, Bell, Clipboard as ClipIcon, PushPin, X } from '@phosphor-icons/react';
import { ClipStart, clipText, useCopied } from '../apps/Clipboard';
import { fileUrl, run } from '../lib/bridge';
import { readTime, reminderAt, upcoming, type Plan } from '../lib/plan';
import { clips, useRecords, useSettings } from '../lib/store';
import { addDays, day, useNow } from '../lib/time';
import { ago } from '../ui/notes';
import { Empty, Head } from './parts';
import type { WidgetProps } from './registry';

export function ClipboardWidget({ visible }: WidgetProps) {
  const s = useSettings().clipboard;
  const all = clips.use();
  const [copied, copy] = useCopied();
  const now = useNow('minute', visible).getTime();
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={ClipIcon} title="Clipboard">
        {s.paused && s.enabled && 'Paused'}
        <button className="icon-btn sm" aria-label="Open the clipboard" onClick={() => run('tool_open', { id: 'clipboard' })}><ArrowsOutSimple size={15} /></button>
      </Head>
      {!s.enabled && !all?.length ? (
        <ClipStart small />
      ) : !all?.length ? (
        <Empty>Copy something and it appears here.</Empty>
      ) : (
        <ul className="-mx-2 mt-1 min-h-0 flex-1 overflow-auto">
          {all.map((c) => (
            <li key={c.id}>
              <button className="flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-fill" title="Copy again" onClick={() => copy(c)}>
                {c.kind === 'image' ? <img src={fileUrl(c.file!)} alt={clipText(c)} draggable={false} className="h-9 max-w-28 rounded object-cover" /> : <span className="min-w-0 flex-1 truncate">{clipText(c)}</span>}
                <span className={`num ml-auto flex flex-none items-center gap-1 text-[0.7rem] ${copied === c.id ? 'text-accent' : 'text-dim'}`}>{c.pinned && <PushPin size={11} weight="fill" />}{copied === c.id ? 'Copied' : ago(c.at, now)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const presets: [string, (n: Date) => Date][] = [
  ['10 min', (n) => new Date(n.getTime() + 600e3)],
  ['1 hour', (n) => new Date(n.getTime() + 3600e3)],
  ['Tonight', (n) => new Date(n.getFullYear(), n.getMonth(), n.getDate(), 19)],
  ['Tomorrow', (n) => new Date(addDays(n, 1).setHours(9, 0, 0, 0))],
];
export function Reminders({ visible }: WidgetProps) {
  const now = useNow('minute', visible);
  const { rows, put, remove } = useRecords<Plan>('plan');
  const [text, setText] = useState('');
  if (!rows) return null;
  const list = upcoming(rows, now.getTime());
  const read = readTime(text, new Date());
  const add = (what: string, when: Date) => {
    put(reminderAt(what || 'Reminder', when));
    setText('');
  };
  const when = (t: number) => {
    const d = new Date(t);
    const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(d);
    return day(d) === day(now) ? time : `${new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(d)} ${time}`;
  };
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={Bell} title="Reminders">{list.length > 0 && <span className="num">{list.length}</span>}</Head>
      <form className="pt-1.5" onSubmit={(e) => { e.preventDefault(); if (read) add(read.text, read.when); }}>
        <input className="field" aria-label="Remind me" placeholder="Call home at 18:30" value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      {text.trim() && (
        <div className="flex flex-wrap gap-1 pt-1.5">
          {read ? <button className="btn primary !px-3 !py-1 text-[0.76rem]" onClick={() => add(read.text, read.when)}>Remind me {when(read.when.getTime())}</button> : presets.filter((p) => p[1](new Date()) > new Date()).map(([n, f]) => <button key={n} className="btn !px-2.5 !py-1 text-[0.76rem]" onClick={() => add(text.trim(), f(new Date()))}>{n}</button>)}
        </div>
      )}
      <ul className="-mx-1.5 min-h-0 flex-1 overflow-auto pt-1">
        {!list.length && !text && <li className="px-1.5 pt-2 text-dim">Nothing coming up. Type what and when.</li>}
        {list.map((r) => (
          <li key={r.id} className="group flex h-7.5 items-center gap-2 rounded-lg px-1.5 hover:bg-fill">
            <span className="min-w-0 flex-1 truncate">{r.text}</span>
            <span className="num flex-none text-[0.74rem] text-dim">{when(r.remindAt!)}</span>
            <button className="opacity-0 group-hover:opacity-70 focus-visible:opacity-100" aria-label={`Cancel ${r.text}`} onClick={() => (r.kind === 'reminder' ? remove(r.id) : put({ ...r, remind: null, remindAt: null }))}><X size={12} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
