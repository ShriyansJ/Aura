import { useEffect, useState, type ReactNode } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { Plus, type Icon } from '@phosphor-icons/react';
import { call, fileUrl, report } from '../lib/bridge';
import { monitors, patch, useSettings, type Settings } from '../lib/store';
import { Segmented, Slider, Toggle } from '../ui/controls';

export function Group({ title, note, children }: { title?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-6" data-line={title}>
      {title && <h3 className="mb-1 pl-1 text-[0.95rem] font-[450]">{title}</h3>}
      {note && <p className="mb-2.5 max-w-[66ch] pl-1 text-dim">{note}</p>}
      <div className="panel divide-y divide-line px-5">{children}</div>
    </section>
  );
}
export function Line({ name, about, children, stack, icon: I }: { name: ReactNode; icon?: Icon; about?: ReactNode; children?: ReactNode; stack?: boolean }) {
  return (
    <div data-line={typeof name === 'string' ? name : undefined} className={stack ? 'py-3' : 'flex min-h-13 items-center justify-between gap-6 py-2'}>
      {I && <I size={22} weight="duotone" className="-mr-3 flex-none text-accent" />}
      <div className={stack ? 'mb-2' : `min-w-0 ${I ? 'flex-1' : ''}`}>
        <div>{name}</div>
        {about && <div className="max-w-[58ch] text-[0.76rem] text-dim">{about}</div>}
      </div>
      {children}
    </div>
  );
}

/** A button that asks once more before it acts. */
export function Confirm({ label, act, busy, off }: { label: string; act: () => void; busy?: string; off?: boolean }) {
  const [sure, set] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => set(false), 4000);
    return () => clearTimeout(t);
  }, [sure]);
  return <button className={`btn ${sure ? 'primary' : ''}`} disabled={off} onClick={() => (sure ? (act(), set(false)) : set(true))}>{busy ?? (sure ? `Click again to ${label.toLowerCase()}` : label)}</button>;
}

/** The icon Windows shows for an installed app. */
export function AppIcon({ target, className = 'size-5.5' }: { target: string; className?: string }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    call<string>('icon_for', { target }).then((p) => live && set(fileUrl(p)), () => {});
    return () => void (live = false);
  }, [target]);
  return src ? <img src={src} alt="" className={`flex-none ${className}`} /> : <span className={`flex-none rounded bg-fill2 ${className}`} />;
}

/** Everything in the Start menu, or a file chosen by hand. */
export function AppPicker({ onPick, folders }: { onPick: (target: string, title: string) => void; folders?: boolean }) {
  const [list, set] = useState<{ title: string; target: string }[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => void call<any>('apps_list').then(set, report), []);
  const hits = list?.filter((a) => a.title.toLowerCase().includes(q.toLowerCase())) ?? [];
  const browse = (directory: boolean) => void open({ directory }).then((p) => p && onPick(p, '')).catch(report);
  return (
    <div className="py-3">
      <div className="mb-2 flex gap-2">
        <input className="field !w-64" aria-label="Search installed apps" placeholder="Search installed apps" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" onClick={() => browse(false)}>Choose a file</button>
        {folders && <button className="btn" onClick={() => browse(true)}>Choose a folder</button>}
      </div>
      <div className="menu h-56 overflow-auto !px-0">
        {!list && <p className="p-2 text-dim">Reading installed apps</p>}
        {hits.slice(0, 80).map((a) => <button key={a.target} onClick={() => onPick(a.target, a.title)}><AppIcon target={a.target} /><span className="truncate">{a.title}</span><Plus className="ml-auto text-dim" /></button>)}
      </div>
    </div>
  );
}

/** One numbered instruction of a setup done outside AURA. */
export const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex gap-3 py-2"><span className="num grid size-5.5 flex-none place-items-center rounded-full bg-fill2 text-[0.74rem]">{n}</span><span className="max-w-[60ch]">{children}</span></li>
);

type Keys<M extends keyof Settings> = Extract<keyof Settings[M], string>;
/** Controls bound to one settings module, so each row only names its key. */
export function bind<M extends Exclude<keyof Settings, 'monitors' | 'theme'>>(module: M, s: Settings) {
  const v = s[module] as any;
  const set = (k: string, x: unknown) => patch({ [module]: { [k]: x } });
  return {
    toggle: (k: Keys<M>, name: string, about?: string) => <Line name={name} about={about}><Toggle label={name} on={!!v[k]} onChange={(x) => set(k, x)} /></Line>,
    slider: (k: Keys<M>, name: string, min: number, max: number, step = 1, show: (n: number) => string = String, fallback?: number, about?: string) => {
      const n = v[k] ?? fallback ?? min;
      return <Line name={name} about={about}><div className="flex w-64 flex-none items-center gap-3"><Slider label={name} value={n} min={min} max={max} step={step} onChange={(x) => set(k, x)} /><span className="num w-14 flex-none text-right text-dim">{show(n)}</span></div></Line>;
    },
    pick: (k: Keys<M>, name: string, options: { id: string; name: string }[], about?: string) => <Line name={name} about={about}><Segmented label={name} value={v[k]} options={options} onChange={(x) => set(k, x)} /></Line>,
  };
}

/** Where an element appears. An unplugged choice is kept and labelled, since it returns with the display. */
export function MonitorPick({ module }: { module: 'notch' | 'dock' | 'companion' | 'notifications' }) {
  const s = useSettings();
  const all = monitors.use();
  const v = s[module].monitor;
  const gone = v !== 'primary' && v !== 'all' && !all.some((m) => m.key === v);
  return (
    <Line name="Display" about={gone ? 'The chosen display is not connected. Using the main display until it returns.' : undefined}>
      <Segmented label="Display" value={v} options={[{ id: 'primary', name: 'Main' }, ...(all.length > 1 ? [{ id: 'all', name: 'All' }, ...all.map((m) => ({ id: m.key, name: m.name }))] : [])]} onChange={(monitor) => patch({ [module]: { monitor } })} />
    </Line>
  );
}
export const pct = (n: number) => `${Math.round(n * 100)}%`;
export const px = (n: number) => `${Math.round(n)} px`;
