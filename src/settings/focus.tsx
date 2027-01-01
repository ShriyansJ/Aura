import { Pause, Play, Stop } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { focus, useLog, useSettings } from '../lib/store';
import { day, duration } from '../lib/time';
import { Dots } from '../ui/Dots';
import { modeName, modes, startFocus, useLeft } from '../widgets/focus';
import { bind, Group, Line } from './parts';

const minutes = (n: number) => `${n} min`;

export function FocusPage() {
  const s = useSettings();
  const b = bind('focus', s);
  const quiet = bind('notifications', s);
  const session = focus.use();
  const left = useLeft(session);
  const today = day();
  const done = Math.round(useLog('focus', today, today).filter((r) => r.ref === 'work' || r.ref === 'custom').reduce((a, r) => a + r.value, 0));
  return (
    <>
      <div className="panel mb-6 flex items-center justify-between gap-6 px-7 py-6">
        <div>
          <Dots text={duration(session ? left : s.focus.work * 60_000)} height={56} />
          <div className="mt-3 text-dim">{session ? (session.ends ? modeName(session.mode) : 'Paused') : done ? `${done} minutes focused today` : 'Ready when you are'}</div>
        </div>
        {session ? (
          <div className="flex gap-2.5">
            <button className="icon-btn solid !size-12" aria-label={session.ends ? 'Pause' : 'Resume'} onClick={() => run('focus_toggle')}>{session.ends ? <Pause size={22} weight="fill" /> : <Play size={22} weight="fill" />}</button>
            <button className="icon-btn !size-12 !bg-fill2" aria-label="End session" onClick={() => run('focus_reset')}><Stop size={19} weight="fill" /></button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">{modes.map((m, i) => <button key={m.id} className={`btn !px-5 !py-2.5 font-[450] ${i ? '' : 'primary'}`} onClick={() => startFocus(m.id, s.focus[m.id])}>{i ? '' : <Play weight="fill" />}{modeName(m.id)}</button>)}</div>
        )}
      </div>
      <Group title="Lengths">
        {b.slider('work', 'Focus', 5, 90, 5, minutes)}
        {b.slider('short', 'Short break', 1, 30, 1, minutes)}
        {b.slider('long', 'Long break', 5, 60, 5, minutes)}
        {b.slider('custom', 'Custom', 5, 180, 5, minutes)}
      </Group>
      <Group title="While you focus">
        {quiet.toggle('quietFocus', 'Hold notifications back')}
        <Line name="Close distracting sites" about={s.blocking.enabled && s.blocking.focus ? `On, ${s.blocking.sites.length} ${s.blocking.sites.length === 1 ? 'site' : 'sites'} listed.` : 'Off. Choose the sites and when to block them.'}><button className="btn" onClick={() => run('tool_open', { id: 'block' })}>Choose sites</button></Line>
      </Group>
    </>
  );
}
