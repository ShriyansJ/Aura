import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Bluetooth, CaretRight, Gauge, MoonStars, Network, Sun, Timer, WifiHigh, WifiSlash } from '@phosphor-icons/react';
import { call, report, run } from '../lib/bridge';
import { focus, patch, useEvent, useSettings } from '../lib/store';
import { duration } from '../lib/time';
import { Slider } from '../ui/controls';
import { Frame } from '../ui/Frame';
import { DevicePick, micIcon, Programs, soundPage, speakerIcon, useMixer, Volume } from '../ui/mixer';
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

/** One big button, with an optional smaller one leading to the Windows page. */
function Tile({ icon, name, about, on, act, page }: { icon: ReactNode; name: string; about: string; on?: boolean; act: () => void; page?: string }) {
  return (
    <div className={`flex h-15 items-stretch overflow-hidden rounded-2xl transition-colors ${on ? 'bg-accent text-(--on-accent)' : 'bg-fill'}`}>
      <button className={`flex min-w-0 flex-1 items-center gap-2.5 pl-3.5 text-left transition-colors ${on ? '' : 'hover:bg-fill'} ${page ? '' : 'pr-3'}`} aria-pressed={on} aria-label={`${name}, ${about}`} onClick={act}>
        <span className="flex-none">{icon}</span>
        <span className="min-w-0 leading-tight"><span className="block truncate font-[450]">{name}</span><span className={`block truncate text-[0.74rem] ${on ? 'opacity-80' : 'text-dim'}`}>{about}</span></span>
      </button>
      {page && <button className={`grid w-8 flex-none place-items-center ${on ? 'hover:bg-black/10' : 'text-dim hover:bg-fill'}`} aria-label={`${name} in Windows settings`} title="Open in Windows settings" onClick={() => run('windows_page', { page })}><CaretRight size={13} weight="bold" /></button>}
    </div>
  );
}

export default function Quick() {
  const shown = useShown();
  const { m, set, device } = useMixer(shown);
  const s = useSettings();
  const session = focus.use();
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
  return (
    <Frame title="Quick settings">
      <div className="h-full space-y-5 overflow-auto px-4 pt-1 pb-5" onKeyDown={(e) => e.key === 'Escape' && void getCurrentWindow().close()}>
        {q && (
          <div className="grid grid-cols-2 gap-2">
            {q.wifi ? <Tile icon={q.wifi.on ? <WifiHigh size={22} /> : <WifiSlash size={22} />} name="Wi-Fi" about={q.wifi.on ? (q.wifi.names[0] ?? 'On') : 'Off'} on={q.wifi.on} act={() => wireless('wifi', !q.wifi!.on)} page="wifi" /> : null}
            {q.wired && !q.wifi?.on && <Tile icon={<Network size={22} />} name="Cable" about={q.wired} act={() => run('windows_page', { page: 'network' })} />}
            {q.bluetooth && <Tile icon={<Bluetooth size={22} />} name="Bluetooth" about={q.bluetooth.on ? q.bluetooth.names.join(', ') || 'On' : 'Off'} on={q.bluetooth.on} act={() => wireless('bluetooth', !q.bluetooth!.on)} page="bluetooth" />}
            {/* Windows lets no other program switch night light, so this one leads to it. */}
            <Tile icon={<MoonStars size={22} />} name="Night light" about={q.night ? 'On' : q.night === false ? 'Off' : 'In Windows settings'} on={!!q.night} act={() => run('windows_page', { page: 'night' })} page="night" />
            {power?.available && <Tile icon={<Gauge size={22} />} name="Performance" about={power.mode === 'games' ? (power.active ? 'On for this game' : 'In games') : power.mode === 'on' ? 'Full power' : 'Normal'} on={power.active} act={() => patch({ performance: { power: power.mode === 'on' ? 'off' : 'on' } })} />}
            <Tile icon={<Timer size={22} />} name="Focus" about={session ? `${duration(left)} left` : `${s.focus.work} minutes`} on={!!session} act={() => (session ? run('focus_reset') : startFocus('work', s.focus.work))} />
          </div>
        )}
        {screens.length > 0 && (
          <section>
            <h2 className="mb-1.5 font-[450]">Brightness</h2>
            {screens.map((x) => (
              <div key={x.id}>
                {screens.length > 1 && <div className="truncate text-dim">{x.name}</div>}
                <div className="flex items-center gap-2"><span className="grid size-6.5 flex-none place-items-center"><Sun size={17} /></span><Slider label={`${x.name} brightness`} value={x.value} min={0} max={100} onChange={(v) => void dim(x.id, v)} /><span className="num w-7 flex-none text-right text-[0.76rem] text-dim">{x.value}</span></div>
              </div>
            ))}
          </section>
        )}
        {m && (
          <>
            <section>
              <h2 className="font-[450]">Speakers</h2>
              <DevicePick label="Speakers" list={m.outputs} pick={device} />
              {m.speakers && <Volume label="Speakers" level={m.speakers} set={(p) => set('speakers', p)} icon={speakerIcon(m.speakers)} />}
            </section>
            <section>
              <h2 className="font-[450]">Microphone</h2>
              <DevicePick label="Microphone" list={m.inputs} pick={device} />
              {m.mic && <Volume label="Microphone" level={m.mic} set={(p) => set('mic', p)} icon={micIcon(m.mic)} />}
            </section>
            <section>
              <div className="mb-2 flex items-baseline justify-between"><h2 className="font-[450]">Programs</h2><button className="text-dim underline hover:text-ink" onClick={soundPage}>Windows sound settings</button></div>
              {m.programs.length ? <Programs m={m} set={set} /> : <p className="text-dim">Nothing has made a sound yet.</p>}
            </section>
          </>
        )}
      </div>
    </Frame>
  );
}
