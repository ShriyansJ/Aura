import type { ReactNode } from 'react';
import { X } from '@phosphor-icons/react';
import { fileUrl, report } from '../lib/bridge';
import { patch, useSettings } from '../lib/store';
import { resolve } from '../theme/theme';
import { Segmented, Slider, Toggle } from '../ui/controls';
import { pickImages } from './media';
import { widgets } from './registry';
import { clockStyles } from './time';
import { PlacePicker } from './weather';

const Row = ({ name, children }: { name: string; children: ReactNode }) => <label className="flex min-h-8 items-center justify-between gap-3"><span>{name}</span>{children}</label>;

/** Per-widget options, shown beside the selected widget in edit mode. */
export function Options({ kind, config, onChange }: { kind: string; config: Record<string, any>; onChange: (c: Record<string, any>) => void }) {
  const s = useSettings();
  const set = (c: Record<string, any>) => onChange({ ...config, ...c });
  const body: Record<string, () => ReactNode> = {
    clock: () => (
      <>
        <div className="mb-1 grid grid-cols-2 gap-1">
          {clockStyles.map((c) => <button key={c.id} onClick={() => set({ style: c.id })} className={`rounded-lg px-2 py-1 ${(config.style ?? resolve(s).clock) === c.id ? 'bg-ink text-tint' : 'bg-fill hover:bg-fill2'}`}>{c.name}</button>)}
        </div>
        <Row name="Seconds"><Toggle label="Seconds" on={!!config.seconds} onChange={(seconds) => set({ seconds })} /></Row>
        <Row name="24-hour"><Toggle label="24-hour" on={config.hour24 ?? s.general.hour24} onChange={(hour24) => set({ hour24 })} /></Row>
        <Row name="No panel"><Toggle label="No panel" on={!!config.bare} onChange={(b) => set({ bare: b })} /></Row>
      </>
    ),
    weather: () => (
      <>
        <Row name="City"><span className="truncate text-dim">{s.weather.place ?? 'Not set'}</span></Row>
        <PlacePicker />
        <Row name="Fahrenheit"><Toggle label="Fahrenheit" on={s.weather.fahrenheit} onChange={(fahrenheit) => patch({ weather: { fahrenheit } })} /></Row>
      </>
    ),
    water: () => <Row name={`Goal: ${config.goal ?? 8}`}><div className="w-28"><Slider label="Daily goal" value={config.goal ?? 8} min={1} max={16} onChange={(goal) => set({ goal })} /></div></Row>,
    countdown: () => (
      <div className="flex flex-col gap-1.5">
        <input className="field" aria-label="Event" placeholder="Event name" value={config.title ?? ''} onChange={(e) => set({ title: e.target.value })} />
        <input className="field" aria-label="Date" type="date" value={config.date ?? ''} onChange={(e) => set({ date: e.target.value })} />
      </div>
    ),
    photos: () => (
      <>
        <Segmented label="Style" value={config.style ?? 'prints'} options={[{ id: 'prints', name: 'Prints' }, { id: 'board', name: 'Board' }, { id: 'panel', name: 'Slideshow' }]} onChange={(style) => set({ style })} />
        <Row name={`Every ${config.seconds ?? 20}s`}><div className="w-28"><Slider label="Seconds per picture" value={config.seconds ?? 20} min={5} max={120} step={5} onChange={(seconds) => set({ seconds })} /></div></Row>
        <div className="my-1 grid max-h-28 grid-cols-4 gap-1 overflow-auto">
          {(config.images ?? []).map((p: string) => (
            <button key={p} aria-label="Remove picture" className="group relative aspect-square overflow-hidden rounded-md" onClick={() => set({ images: config.images.filter((x: string) => x !== p) })}>
              <img src={fileUrl(p)} alt="" className="size-full object-cover" /><X className="absolute inset-0 m-auto opacity-0 drop-shadow group-hover:opacity-100" size={18} weight="bold" color="white" />
            </button>
          ))}
        </div>
        <button className="btn w-full" onClick={() => void pickImages().then((p) => set({ images: [...new Set([...(config.images ?? []), ...p])] }), report)}>Add pictures</button>
      </>
    ),
    focus: () => <>{([['work', 'Focus', 90], ['short', 'Short break', 30], ['long', 'Long break', 60], ['custom', 'Custom', 180]] as const).map(([k, n, max]) => <Row key={k} name={`${n}: ${s.focus[k]} min`}><div className="w-24"><Slider label={n} value={s.focus[k]} min={1} max={max} onChange={(v) => patch({ focus: { [k]: v } })} /></div></Row>)}</>,
    games: () => <Segmented label="Style" value={config.style ?? 'covers'} options={[{ id: 'covers', name: 'Covers' }, { id: 'list', name: 'List' }]} onChange={(style) => set({ style })} />,
    habits: () => <Row name="Four-week history"><Toggle label="Four-week history" on={!!config.history} onChange={(history) => set({ history })} /></Row>,
  };
  return (
    <div>
      <h3 className="mb-1.5 text-[0.92rem] font-[450]">{widgets[kind].title}</h3>
      {body[kind]?.() ?? <p className="text-dim">{widgets[kind].about}. Drag to move, or pull the corner to resize.</p>}
    </div>
  );
}
