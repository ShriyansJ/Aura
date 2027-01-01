import { useEffect, useState } from 'react';
import { ArrowCounterClockwise, Pause, Play, Timer } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { focus, useLog, useSettings, type Session } from '../lib/store';
import { day, duration } from '../lib/time';
import { Ring } from '../ui/controls';
import { Head } from './parts';
import type { WidgetProps } from './registry';

export const modes: { id: Session['mode']; name: string }[] = [
  { id: 'work', name: 'Focus' },
  { id: 'short', name: 'Short' },
  { id: 'long', name: 'Long' },
  { id: 'custom', name: 'Custom' },
];
export const modeName = (m: string) => ({ work: 'Focus', short: 'Short break', long: 'Long break', custom: 'Custom' })[m] ?? m;

export function useLeft(s: Session | null, active = true) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!s?.ends || !active) return;
    const i = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(i);
  }, [s, active]);
  return s ? (s.ends ? Math.max(0, s.ends - Date.now()) : s.left_ms) : 0;
}
export const startFocus = (mode: string, minutes: number) => run('focus_start', { mode, minutes, day: day(), label: modeName(mode) });

export function Focus({ w, h, visible }: WidgetProps) {
  const s = focus.use();
  const cfg = useSettings().focus;
  const [mode, setMode] = useState<Session['mode']>('work');
  const left = useLeft(s, visible);
  const today = day();
  const done = useLog('focus', today, today).filter((r) => r.ref === 'work' || r.ref === 'custom');
  const minutes = Math.round(done.reduce((a, r) => a + r.value, 0));
  const active = s?.mode ?? mode;
  const size = Math.max(90, Math.min(w - 48, h - 168));
  return (
    <div className="flex h-full flex-col items-center gap-2 px-4 py-3">
      <div className="w-full"><Head icon={Timer} title="Focus timer">{minutes > 0 && `${minutes} min today`}</Head></div>
      <div className="flex gap-0.5 text-[0.74rem]" role="radiogroup" aria-label="Session type">
        {modes.map((m) => (
          <button key={m.id} role="radio" aria-checked={active === m.id} disabled={!!s} onClick={() => setMode(m.id)} className={`rounded-full px-2 py-0.5 transition-colors ${active === m.id ? 'bg-accent text-(--on-accent)' : s ? 'text-faint' : 'text-dim hover:bg-fill'}`}>
            {m.name}
          </button>
        ))}
      </div>
      <div className="grid flex-1 place-items-center">
        <Ring size={size} stroke={Math.max(6, size * 0.06)} value={s ? left / s.total_ms : 1}>
          <span className="num leading-none font-[400]" style={{ fontSize: size * 0.22 }}>{duration(s ? left : cfg[mode] * 60_000)}</span>
        </Ring>
      </div>
      <div className="flex items-center gap-2">
        <button className="icon-btn solid" style={{ width: '2.4rem', height: '2.4rem' }} aria-label={s ? (s.ends ? 'Pause' : 'Resume') : 'Start'} onClick={() => (s ? run('focus_toggle') : startFocus(mode, cfg[mode]))}>
          {s?.ends ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
        </button>
        {s && <button className="icon-btn" aria-label="Reset" onClick={() => run('focus_reset')}><ArrowCounterClockwise size={18} /></button>}
      </div>
    </div>
  );
}
