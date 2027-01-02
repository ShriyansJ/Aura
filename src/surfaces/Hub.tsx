import { useEffect, useState } from 'react';
import { Bell, GearSix, Moon, Trash, X } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { access, notes, patch, useSettings, type Note } from '../lib/store';
import { useNow } from '../lib/time';
import { ago, AppIcon } from '../ui/notes';
import { blocked, Setup } from '../widgets/messages';
import { Pop, type Opened } from './Pop';

/** How many of one app's are shown before the rest have to be asked for. */
const FEW = 3;

function App({ list, now, close }: { list: Note[]; now: number; close: () => void }) {
  const [all, setAll] = useState(false);
  const { name, icon } = list[0];
  const shown = all ? list : list.slice(0, FEW);
  return (
    <section aria-label={name} className="rounded-2xl bg-fill p-1.5">
      <header className="group flex h-8 items-center gap-2 pr-1 pl-1.5">
        <AppIcon icon={icon} name={name} size={18} />
        <h3 className="min-w-0 truncate text-[0.8rem] text-dim">{name}</h3>
        {list.length > 1 && <span className="num text-[0.72rem] text-faint">{list.length}</span>}
        <button className="icon-btn sm ml-auto" aria-label={`Clear everything from ${name}`} title="Clear these" onClick={() => run('notify_remove', { ids: list.map((n) => n.id) })}><X size={12} /></button>
      </header>
      {shown.map((n) => (
        <div key={n.id} className="group relative">
          <button className="block w-full rounded-xl px-2 py-1.5 text-left hover:bg-fill" onClick={() => { run('notify_open', { id: n.id }); close(); }}>
            <span className="flex items-baseline gap-2">
              {!n.read && <i role="img" aria-label="New" className="size-1.75 flex-none self-center rounded-full bg-accent" />}
              <span className={`truncate ${n.read ? '' : 'font-[500]'}`}>{n.title}</span>
              <span className="num ml-auto flex-none text-[0.7rem] text-dim transition-opacity group-hover:opacity-0">{ago(n.at, now)}</span>
            </span>
            <span className="line-clamp-2 text-[0.78rem] leading-snug [overflow-wrap:anywhere] text-dim">{n.body || 'Preview hidden'}</span>
          </button>
          <button className="icon-btn sm absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Dismiss ${n.title}`} onClick={() => run('notify_remove', { ids: [n.id] })}><X size={12} /></button>
        </div>
      ))}
      {list.length > FEW && <button className="w-full rounded-xl px-2 py-1 text-left text-[0.76rem] text-dim hover:bg-fill hover:text-ink" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${list.length - FEW} more`}</button>}
    </section>
  );
}

/** Everything the apps have sent, above the bell on the dock. */
export function Hub(p: Opened) {
  const all = notes.use();
  const s = useSettings().notifications;
  const may = access.use();
  const now = useNow('minute').getTime();
  const shut = blocked(s.enabled, may);
  // What has been looked at is no longer new.
  useEffect(() => () => {
    if (notes.get()?.some((n) => !n.read)) run('notify_read', { ids: null });
  }, []);
  const apps = [...Map.groupBy(all ?? [], (n) => n.app).values()];
  return (
    <Pop {...p} name="Notification centre" w={372} h={Math.min(560, (p.edge === 'left' || p.edge === 'right' ? innerHeight : innerHeight - p.offset) - 10)} grows className="flex-col p-3">
      <header className="flex flex-none items-center gap-0.5 pb-2 pl-2">
        <h2 className="flex-1 text-[0.95rem]">Notifications</h2>
        {!shut && !!all?.length && <button className="icon-btn sm" aria-label="Clear all" title="Clear all, in Windows too" onClick={() => run('notify_remove', { ids: null })}><Trash size={15} /></button>}
        <button className="icon-btn sm" aria-label="Notification settings" title="Settings" onClick={() => { run('settings_open', { page: 'notifications' }); p.close(); }}><GearSix size={16} /></button>
      </header>
      {shut ? <div className="h-44"><Setup what="These" /></div> : (
        <>
          <button role="switch" aria-checked={s.quiet} onClick={() => patch({ notifications: { quiet: !s.quiet } })} className={`mb-2 flex flex-none items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors ${s.quiet ? 'bg-ink text-tint' : 'bg-fill hover:bg-fill2'}`}>
            <Moon size={18} weight={s.quiet ? 'fill' : 'regular'} className="flex-none" />
            <span className="leading-snug"><span className="block">Do not disturb</span><span className={`block text-[0.76rem] ${s.quiet ? 'opacity-75' : 'text-dim'}`}>{s.quiet ? 'Only priority apps pop up. The rest wait here.' : 'Pop-ups are on'}</span></span>
          </button>
          <div className="-mr-1.5 flex min-h-0 flex-col gap-2 overflow-auto pr-1.5">
            {apps.map((l) => <App key={l[0].app} list={l} now={now} close={p.close} />)}
            {all && !all.length && <p className="flex items-center justify-center gap-2 py-9 text-dim"><Bell size={17} /> Nothing new</p>}
          </div>
        </>
      )}
    </Pop>
  );
}
