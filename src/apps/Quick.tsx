import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Bluetooth, Gauge, MoonStars, Network, Sun, Timer, WifiHigh, WifiSlash } from '@phosphor-icons/react';
import { call, report, run } from '../lib/bridge';
import { focus, notes, patch, useEvent, useSettings } from '../lib/store';
import { clock, duration, useNow } from '../lib/time';
import { Pill } from '../ui/controls';
import { Dots } from '../ui/Dots';
import { Frame } from '../ui/Frame';
import { Fader, micIcon, Programs, soundPage, speakerIcon, useMixer } from '../ui/mixer';
import { ago, AppIcon } from '../ui/notes';
import { startFocus, useLeft } from '../widgets/focus';

export interface Power {
  mode: 'off' | 'games' | 'on';
  active: boolean;
  available: boolean;
}
interface Wireless {
  on: boolean;
  names: string[];
}
interface State {
  wifi: Wireless | null;
  bluetooth: Wireless | null;
  wired: string | null;
  night: boolean | null;
  power: Power;
}
interface Screen {
  id: string;
  name: string;
  value: number;
}

/** False while the window is minimised, so nothing is read for nobody. */
export function useShown() {
  const [on, set] = useState(!document.hidden);
  useEffect(() => {
    const f = () => set(!document.hidden);
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return on;
}

/** A round switch with its state underneath, and the Windows page behind its name. */
function Tile({ icon, name, about, on, act, page }: { icon: ReactNode; name: string; about: string; on?: boolean; act: () => void; page?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center text-center">
      <button className={`grid size-13 place-items-center rounded-full transition-[background,transform] active:scale-94 ${on ? 'bg-ink text-tint' : 'bg-fill2 hover:bg-fill2/80'}`} aria-pressed={on} aria-label={`${name}, ${about}`} onClick={act}>{icon}</button>
      <button className="mt-1.5 w-full min-w-0 rounded-lg px-0.5 leading-tight hover:bg-fill disabled:hover:bg-transparent" disabled={!page} aria-label={`${name} in Windows settings`} title={page ? 'Open in Windows settings' : undefined} onClick={() => run('windows_page', { page })}>
        <span className="block truncate text-[0.8rem]">{name}</span>
        <span className="block truncate text-[0.72rem] text-dim">{about}</span>
      </button>
    </div>
  );
}

export default function Quick() {
  const shown = useShown();
  const { m, set, device } = useMixer(shown);
  const s = useSettings();
  const session = focus.use();
  const all = notes.use();
  const waiting = s.notifications.enabled ? (all ?? []).filter((n) => !n.read) : [];
  const left = useLeft(session, shown);
  const [q, setQ] = useState<State | null>(null);
  const [screens, setScreens] = useState<Screen[]>([]);
  const read = useCallback(() => void call<State>('quick_get').then(setQ, report), []);
  useEffect(() => {
    if (!shown) return;
    read();
    void call<Screen[]>('brightness_get').then(setScreens, report);
    const t = setInterval(read, 4000);
    return () => clearInterval(t);
  }, [shown, read]);
  useEvent<Power>('power:changed', useCallback((power) => setQ((v) => v && { ...v, power }), []));

  const wireless = (kind: 'wifi' | 'bluetooth', on: boolean) => {
    setQ((v) => v && { ...v, [kind]: { on, names: [] } });
    void call('quick_radio', { kind, on }).catch(report).finally(() => setTimeout(read, 700));
  };
  // A screen takes a moment to answer, so only the newest value is sent once it has.
  const light = useRef<{ busy: boolean; next: [string, number] | null }>({ busy: false, next: null });
  const dim = async (id: string, value: number) => {
    setScreens((l) => l.map((x) => (x.id === id ? { ...x, value } : x)));
    const b = light.current;
    b.next = [id, value];
    if (b.busy) return;
    b.busy = true;
    while (b.next) {
      const [id, value]: [string, number] = b.next;
      b.next = null;
      await call('brightness_set', { id, value }).catch(report);
    }
    b.busy = false;
  };
  const power = q?.power;
  const now = useNow('minute', shown);
  const t = clock(now, s.general.hour24);
  return (
    <Frame title="Quick settings">
      <div className="h-full space-y-5 overflow-auto px-5 pt-1 pb-5" onKeyDown={(e) => e.key === 'Escape' && void getCurrentWindow().close()}>
        <header>
          <Dots text={`${t.h}:${t.m}`} height={38} />
          <div className="mt-2.5">{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}{t.suffix && ` ${t.suffix}`}</div>
        </header>
        {q && (
          <div className="grid grid-cols-3 gap-x-1.5 gap-y-3.5">
            {q.wifi ? <Tile icon={q.wifi.on ? <WifiHigh size={22} /> : <WifiSlash size={22} />} name="Wi-Fi" about={q.wifi.on ? (q.wifi.names[0] ?? 'On') : 'Off'} on={q.wifi.on} act={() => wireless('wifi', !q.wifi!.on)} page="wifi" /> : null}
            {q.wired && !q.wifi?.on && <Tile icon={<Network size={22} />} name="Cable" about={q.wired} act={() => run('windows_page', { page: 'network' })} />}
            {q.bluetooth && <Tile icon={<Bluetooth size={22} />} name="Bluetooth" about={q.bluetooth.on ? q.bluetooth.names.join(', ') || 'On' : 'Off'} on={q.bluetooth.on} act={() => wireless('bluetooth', !q.bluetooth!.on)} page="bluetooth" />}
            {/* Windows lets no other program switch night light, so this one leads to it. */}
            <Tile icon={<MoonStars size={22} />} name="Night light" about={q.night ? 'On' : q.night === false ? 'Off' : 'In Windows settings'} on={!!q.night} act={() => run('windows_page', { page: 'night' })} page="night" />
            {power?.available && <Tile icon={<Gauge size={22} />} name="Performance" about={power.mode === 'games' ? (power.active ? 'On for this game' : 'In games') : power.mode === 'on' ? 'Full power' : 'Normal'} on={power.active} act={() => patch({ performance: { power: power.mode === 'on' ? 'off' : 'on' } })} />}
            <Tile icon={<Timer size={22} />} name="Focus" about={session ? `${duration(left)} left` : `${s.focus.work} minutes`} on={!!session} act={() => (session ? run('focus_reset') : startFocus('work', s.focus.work))} />
          </div>
        )}
        {(screens.length > 0 || m) && (
          <section className="space-y-2">
            {m?.speakers && <Fader what="speakers" label="Speakers" level={m.speakers} set={set} icon={speakerIcon(m.speakers)} list={m.outputs} pick={device} />}
            {m?.mic && <Fader what="mic" label="Microphone" level={m.mic} set={set} icon={micIcon(m.mic)} list={m.inputs} pick={device} />}
            {screens.map((x) => <div key={x.id} className="flex pr-9.5"><Pill label={`${x.name} brightness`} name={screens.length > 1 ? x.name : 'Brightness'} icon={<Sun size={18} />} value={x.value} onChange={(v) => void dim(x.id, v)} /></div>)}
          </section>
        )}
        {m && (
          <>
            <section>
              <div className="mb-2 flex items-baseline justify-between"><h2 className="font-[450]">Programs</h2><button className="text-dim underline hover:text-ink" onClick={soundPage}>Windows sound settings</button></div>
              {m.programs.length ? <Programs m={m} set={set} /> : <p className="text-dim">Nothing has made a sound yet.</p>}
            </section>
          </>
        )}
        {waiting.length > 0 && (
          <section>
            <div className="mb-2 flex items-center justify-between"><h2 className="font-[450]">Notifications</h2><button className="btn !py-1" onClick={() => run('notify_read', { ids: waiting.map((n) => n.id) })}>Clear all</button></div>
            <ul className="space-y-1.5">
              {waiting.slice(0, 5).map((n) => (
                <li key={n.id}>
                  <button className="flex w-full items-center gap-3 rounded-2xl bg-fill px-3.5 py-2.5 text-left hover:bg-fill2" aria-label={`Open ${n.name}`} onClick={() => run('notify_open', { id: n.id })}>
                    <AppIcon icon={n.icon} name={n.name} size={26} />
                    <span className="min-w-0 flex-1 leading-snug"><span className="flex items-baseline gap-2"><span className="min-w-0 flex-1 truncate font-[450]">{n.title}</span><span className="flex-none text-[0.72rem] text-dim">{ago(n.at)}</span></span><span className="block truncate text-dim">{n.body.replace(/\n/g, ' ') || 'Preview hidden'}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Frame>
  );
}
