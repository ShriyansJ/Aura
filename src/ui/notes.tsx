import { useEffect, useState } from 'react';
import { fileUrl } from '../lib/bridge';

/** The sending app's icon, or its first letter. Windows does not pass on the sender's own picture. */
export function AppIcon({ icon, name, size }: { icon: string | null; name: string; size: number }) {
  const [broken, setBroken] = useState(false);
  if (icon && !broken) return <img src={fileUrl(icon)} alt={name} title={name} draggable={false} onError={() => setBroken(true)} className="flex-none" style={{ width: size, height: size }} />;
  return <span title={name} className="grid flex-none place-items-center rounded-[28%] bg-accent font-[500] text-(--on-accent)" style={{ width: size, height: size, fontSize: size * 0.48 }}>{[...name][0]?.toUpperCase() ?? '?'}</span>;
}

/** "now", "4m", "2h", then the weekday. */
export function ago(at: number, now = Date.now()) {
  const m = Math.floor((now - at) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(at);
}

/** Calls `done` after `ms` unless paused. Pausing keeps the time already spent. */
export function useExpiry(ms: number | null, paused: boolean, done: () => void) {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    if (left === null || paused) return;
    const began = Date.now();
    const t = setTimeout(done, left);
    return () => {
      clearTimeout(t);
      // Leave at least a moment to read after the pointer moves away.
      setLeft(Math.max(1200, left - (Date.now() - began)));
    };
  }, [paused]);
}
