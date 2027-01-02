import { useMemo } from 'react';
import { Bell, BellSlash, ChatCircle, Checks, Trash, X } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { conversations } from '../lib/messages';
import { access, notes, patch, useSettings, type Note } from '../lib/store';
import { useNow } from '../lib/time';
import { AppIcon, ago } from '../ui/notes';
import { Empty, Head } from './parts';
import type { WidgetProps } from './registry';

/** What to say when nothing can be shown yet, or null when notifications are flowing. */
export function Setup({ what }: { what: string }) {
  const on = useSettings().notifications.enabled;
  const may = access.use();
  if (!on)
    return (
      <Empty>
        <p>{what} come from the notifications Windows receives. They stay on this PC.</p>
        <button className="btn" onClick={() => patch({ notifications: { enabled: true } })}>Turn on</button>
      </Empty>
    );
  if (may === 'denied' || may === 'unavailable' || may === 'unspecified')
    return (
      <Empty>
        <BellSlash size={26} weight="duotone" className="text-accent" />
        <p>Windows is not letting AURA read notifications.</p>
        <button className="btn" onClick={() => run('notify_settings', { page: 'access' })}>Open Windows settings</button>
      </Empty>
    );
  return null;
}
export const blocked = (on: boolean, may: string) => !on || ['denied', 'unavailable', 'unspecified'].includes(may);

function Row({ n, more, now, onOpen, onRemove }: { n: Note; more?: number; now: Date; onOpen: () => void; onRemove: () => void }) {
  return (
    <div className="group relative">
      <button onClick={onOpen} className="flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-fill">
        <AppIcon icon={n.icon} name={n.name} size={28} />
        <span className="min-w-0 flex-1 leading-snug">
          <span className="flex items-baseline gap-2">
            <span className={`truncate ${n.read ? '' : 'font-[500]'}`}>{n.title}</span>
            <span className="num ml-auto flex-none text-[0.68rem] text-faint transition-opacity group-hover:opacity-0">{ago(n.at, now.getTime())}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="truncate text-[0.76rem] text-dim">{n.body.replace(/\n/g, ' ') || 'Preview hidden'}</span>
            {!n.read && (more && more > 1 ? <span className="num ml-auto grid h-4 min-w-4 flex-none place-items-center rounded-full bg-accent px-1 text-[0.62rem] font-[500] text-(--on-accent)">{more}</span> : <span aria-label="Unread" className="ml-auto size-2 flex-none rounded-full bg-accent" />)}
          </span>
        </span>
      </button>
      <button aria-label={`Remove ${n.title}`} onClick={onRemove} className="icon-btn sm absolute top-0.5 right-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"><X size={11} /></button>
    </div>
  );
}

export function Messages({ visible }: WidgetProps) {
  const all = notes.use();
  const on = useSettings().notifications.enabled;
  const may = access.use();
  const now = useNow('minute', visible);
  const list = useMemo(() => conversations(all ?? []), [all]);
  const unread = list.filter((c) => c.unread);
  return (
    <div className="flex h-full flex-col gap-1.5 p-3.5">
      <Head icon={ChatCircle} title="Messages">
        {unread.length > 0 && <button className="icon-btn sm" aria-label="Mark all as read" title="Mark all as read" onClick={() => run('notify_read', { ids: unread.flatMap((c) => c.ids) })}><Checks size={15} /></button>}
      </Head>
      {blocked(on, may) ? <Setup what="Messages" /> : !list.length ? <Empty><p>{all ? 'No messages yet' : ''}</p></Empty> : (
        <div className="-mx-1.5 min-h-0 flex-1 overflow-auto">
          {list.map((c) => <Row key={c.latest.id} n={c.latest} more={c.unread} now={now} onOpen={() => { run('notify_read', { ids: c.ids }); run('notify_open', { id: c.latest.id }); }} onRemove={() => run('notify_remove', { ids: c.ids })} />)}
        </div>
      )}
    </div>
  );
}

export function Notifications({ visible }: WidgetProps) {
  const all = notes.use();
  const on = useSettings().notifications.enabled;
  const may = access.use();
  const now = useNow('minute', visible);
  const unread = all?.some((n) => !n.read);
  return (
    <div className="flex h-full flex-col gap-1.5 p-3.5">
      <Head icon={Bell} title="Notifications">
        {unread && <button className="icon-btn sm" aria-label="Mark all as read" title="Mark all as read" onClick={() => run('notify_read', { ids: null })}><Checks size={15} /></button>}
        {!!all?.length && <button className="icon-btn sm" aria-label="Clear all" title="Clear all, in Windows too" onClick={() => run('notify_remove', { ids: null })}><Trash size={14} /></button>}
      </Head>
      {blocked(on, may) ? <Setup what="These" /> : !all?.length ? <Empty><p>{all ? 'Nothing new' : ''}</p></Empty> : (
        <div className="-mx-1.5 min-h-0 flex-1 overflow-auto">
          {all.map((n) => <Row key={n.id} n={n} now={now} onOpen={() => run('notify_open', { id: n.id })} onRemove={() => run('notify_remove', { ids: [n.id] })} />)}
        </div>
      )}
    </div>
  );
}
