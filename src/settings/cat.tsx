import { useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import { PencilSimple } from '@phosphor-icons/react';
import sheet from '../../shared/companions.json';
import { run } from '../lib/bridge';
import { patch, useSettings } from '../lib/store';
import { catFor, Sprite } from '../surfaces/Companion';
import { resolve } from '../theme/theme';
import { Editable } from '../ui/controls';
import { bind, Group, Line, MonitorPick, pct } from './parts';

const SIZES = [{ id: 2, name: 'Tiny' }, { id: 3, name: 'Small' }, { id: 4, name: 'Chunky' }];

function Chip({ on, children, act, one }: { on?: boolean; children: string; act: () => void; one?: boolean }) {
  return <button {...(one ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })} className={`btn !px-4 font-[450] ${on ? 'primary' : ''}`} onClick={act}>{children}</button>;
}

export function CatPage() {
  const s = useSettings();
  const c = s.companion;
  const b = bind('companion', s);
  const set = (v: Partial<typeof c>) => patch({ companion: v });
  const id = catFor(c.character, resolve(s).theme.companion);
  const cat = sheet.characters.find((x) => x.id === id)!;
  const [hover, setHover] = useState<string | null>(null);
  const [fed, setFed] = useState(0);
  const feed = () => {
    void emit('companion:feed');
    setFed(Date.now());
    setTimeout(() => setFed(0), 6200);
  };
  return (
    <>
      <div className="mt-9 mb-6 grid grid-cols-[minmax(0,2fr)_minmax(0,3.3fr)] gap-6">
        <div className="flex min-h-100 flex-col">
          <label className="flex items-center gap-2">
            <Editable key={id} label="Its name" value={c.name || cat.name} onCommit={(name) => set({ name: name.trim() === cat.name ? '' : name.trim() })} className="max-w-60 text-[1.75rem] leading-tight font-[420] [field-sizing:content]" />
            <PencilSimple size={17} className="text-dim" />
          </label>
          <span className="text-dim">{cat.breed}</span>
          <div className="grid flex-1 place-items-center overflow-hidden"><Sprite id={id} anim={fed ? 'eat' : 'idle'} scale={9} flip /></div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div role="radiogroup" aria-label="Cat" className="panel grid grid-cols-5 gap-1.5 p-3">
            {sheet.characters.map((x) => (
              <button key={x.id} role="radio" aria-checked={id === x.id} aria-label={`${x.name}, ${x.breed}`} title={x.breed} onPointerEnter={() => setHover(x.id)} onPointerLeave={() => setHover(null)} onClick={() => set({ character: x.id, name: '' })} className={`grid h-22 place-items-center rounded-2xl transition-colors ${id === x.id ? 'bg-fill2 shadow-[inset_0_0_0_2px_rgb(var(--accent))]' : 'hover:bg-fill'}`}>
                <Sprite id={x.id} anim={hover === x.id ? 'pet' : 'sit'} scale={2} flip />
              </button>
            ))}
          </div>
          <div className="panel space-y-3.5 p-5">
            <h3 className="text-dim">What it does</h3>
            <div className="flex flex-wrap gap-2">
              <Chip on={c.enabled} act={() => set({ enabled: !c.enabled })}>Lives in my PC</Chip>
              <Chip on={c.followCursor} act={() => set({ followCursor: !c.followCursor })}>Follows my mouse</Chip>
              <Chip on={c.naps} act={() => set({ naps: !c.naps })}>Naps</Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2" role="radiogroup" aria-label="Size">
                <span className="mr-2 text-dim">Size</span>
                {SIZES.map((x) => <Chip key={x.id} one on={c.size === x.id} act={() => set({ size: x.id })}>{x.name}</Chip>)}
              </div>
              <div className="ml-auto flex gap-2">
                <Chip on={c.tells} act={() => set({ tells: !c.tells })}>Tells me who messaged</Chip>
                <button className="btn !px-4 font-[450]" disabled={!c.enabled || !!fed} onClick={feed}>Feed</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Group title="More" note={`Drag it anywhere, or click to pet it. It works while you focus and celebrates when you finish.${c.tells && !s.notifications.enabled ? ' To know who messaged it needs notifications, which are off.' : ''}`}>
        <MonitorPick module="companion" />
        {b.pick('layer', 'Stays', [{ id: 'top', name: 'Above windows' }, { id: 'desktop', name: 'On the desktop' }])}
        {b.toggle('wander', 'Walks around')}
        {b.slider('frequency', 'Liveliness', 0.1, 1, 0.05, pct)}
        {b.toggle('speech', 'Speech bubbles')}
        {c.character && <Line name="Cat of the look" about="Each look comes with its own cat."><button className="btn" onClick={() => set({ character: null, name: '' })}>Let the look choose</button></Line>}
        <Line name="Put it back" about="Returns it to its spot on the dock."><button className="btn" onClick={() => { patch({ monitors: Object.fromEntries(Object.entries(s.monitors).filter(([, v]: any) => v.companion).map(([k]) => [k, { companion: null }])) }); setTimeout(() => run('surfaces_reconcile'), 200); }}>Reset position</button></Line>
      </Group>
    </>
  );
}
