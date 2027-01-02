import { useEffect, useState } from 'react';
import { call, report, run } from '../lib/bridge';
import { remote, useSettings } from '../lib/store';
import { bytes } from '../lib/time';
import { bind, Confirm, Group, Line } from './parts';

interface Copy {
  id: string;
  at: number;
  size: number;
  why: 'daily' | 'manual' | 'before';
}
export const backups = remote<{ copies: Copy[]; folder: string; problem: string | null } | null>(null, () => call('backup_state'), 'backup:changed');
const WHY = { daily: 'Made by itself', manual: 'Made by you', before: 'Made just before a big change' };
const when = (at: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(at * 1000);

export function Backups() {
  const s = useSettings();
  const b = bind('general', s);
  const state = backups.use();
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 6000);
    return () => clearTimeout(t);
  }, [done]);
  const go = (id: string, cmd: string, args?: Record<string, unknown>) => {
    setBusy(id);
    void call(cmd, args).then(() => setDone(cmd === 'backup_restore'), report).finally(() => setBusy(null));
  };
  const copies = state?.copies ?? [];
  return (
    <Group title="Backups" note="Keeps copies of your settings, widgets, notes, tasks, plans, boards and drawings in a folder of their own on this PC. Sign-ins, clipboard and notifications are left out.">
      {b.toggle('backups', 'Back up every day', 'In the background, never during a game. Keeps a week of days, then a month of weeks.')}
      <Line name={done ? 'Everything is back as it was then' : copies[0] ? `Last backup: ${when(copies[0].at)}` : 'No backup yet'} about={state?.problem ?? (done ? 'What you had before is in the list too, if you change your mind.' : copies[0] ? undefined : s.general.backups ? 'The first is made a few minutes after AURA starts.' : undefined)}>
        <div className="flex flex-none gap-2">
          <button className="btn" onClick={() => run('backup_open')}>Open folder</button>
          <button className="btn primary" disabled={!!busy} onClick={() => go('now', 'backup_now')}>{busy === 'now' ? 'Backing up' : 'Back up now'}</button>
        </div>
      </Line>
      {copies.slice(0, all ? undefined : 3).map((c) => (
        <Line key={c.id} name={<span className="num">{when(c.at)}</span>} about={`${WHY[c.why]}, ${bytes(c.size)}`}>
          <Confirm label="Restore" busy={busy === c.id ? 'Restoring' : undefined} off={!!busy} act={() => go(c.id, 'backup_restore', { id: c.id })} />
        </Line>
      ))}
      {copies.length > 3 && <button className="w-full py-2.5 text-dim hover:text-ink" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${copies.length}`}</button>}
    </Group>
  );
}
