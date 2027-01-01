import { useEffect, useState } from 'react';
import { call, report } from '../lib/bridge';
import { updates, updatesDo, useSettings } from '../lib/store';
import { bind, Group, Line } from './parts';

/** Looking for a newer AURA, and installing it. */
export function Updates() {
  const s = useSettings();
  const u = updates.use();
  const b = bind('general', s);
  const [now, setNow] = useState('');
  useEffect(() => void call<{ version: string }>('app_info').then((i) => setNow(i.version), report), []);
  const busy = u.status === 'downloading' || u.status === 'installing';
  const ready = u.status === 'available' || busy;
  const about = {
    idle: undefined,
    checking: 'Asking GitHub',
    current: 'This is the newest version.',
    available: u.error ?? 'AURA closes, installs it and opens again. Your settings, notes and widgets stay as they are.',
    downloading: `Downloading, ${u.percent}%`,
    installing: 'Installing. AURA will close and open again.',
    failed: u.error,
  }[u.status];
  return (
    <Group title="Updates">
      <Line name={ready ? `AURA ${u.version} is ready` : now ? `AURA ${now}` : 'AURA'} about={<span role="status">{about}</span>}>
        {ready
          ? <button className="btn primary" disabled={busy} onClick={() => updatesDo('install')}>{u.error ? 'Try again' : 'Update now'}</button>
          : <button className="btn" disabled={u.status === 'checking'} onClick={() => updatesDo('check')}>Check for updates</button>}
      </Line>
      {ready && u.notes && <p className="max-h-48 overflow-auto py-3 whitespace-pre-line text-dim select-text">{u.notes}</p>}
      {b.toggle('checkUpdates', 'Look for updates', "Asks AURA's GitHub page once a day. Nothing is installed until you choose to.")}
    </Group>
  );
}
