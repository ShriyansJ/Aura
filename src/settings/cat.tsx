import { useCallback, useState } from 'react';
import { Heart, LockSimple, PencilSimple } from '@phosphor-icons/react';
import sheet from '../../shared/companions.json';
import { bond, total, unlocked, UNLOCKS, upNext } from '../lib/bond';
import { feed, nameOf, outfit, slotOf, useMeal, type Slot, type Thing } from '../lib/cat';
import { run } from '../lib/bridge';
import { patch, useEvent, useSettings } from '../lib/store';
import { catFor } from '../surfaces/Companion';
import { resolve } from '../theme/theme';
import { Editable } from '../ui/controls';
import { Item, Sprite } from '../ui/Sprite';
import { bind, Group, Line, MonitorPick, pct } from './parts';

const SIZES = [{ id: 2, name: 'Tiny' }, { id: 3, name: 'Small' }, { id: 4, name: 'Chunky' }];

function Chip({ on, children, act, one }: { on?: boolean; children: string; act: () => void; one?: boolean }) {
  return <button data-line={children} {...(one ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })} className={`btn !px-4 font-[450] ${on ? 'primary' : ''}`} onClick={act}>{children}</button>;
}

const SLOTS: [Slot, string][] = [['food', 'Likes to eat'], ['toy', 'Plays with'], ['bed', 'Sleeps on'], ['head', 'On its head'], ['face', 'On its nose'], ['neck', 'Round its neck']];

/** What it can eat, play with, sleep on and wear. More comes with time. */
function Things({ name }: { name: string }) {
  const c = useSettings().companion;
  const days = bond.use();
  if (!days) return null;
  const points = total(days);
  const have = unlocked(points);
  const next = upNext(points);
  return (
    <section aria-label="Its things" data-line="Its things" className="panel mb-6 px-6 py-5">
      <div className="mb-5 flex items-center gap-5">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-baseline gap-2 text-[1.08rem] font-[420]">{name} and you <span className="num flex items-center gap-1 self-center text-[0.86rem] text-accent"><Heart weight="fill" size={14} /> {points.toLocaleString()}</span></h3>
          <p className="max-w-[62ch] text-dim">Hearts come with every day and hour you use this PC with AURA open, with focus sessions, and with meals and petting.</p>
        </div>
        {next ? (
          <div className="flex w-72 flex-none items-center gap-3.5">
            <span className="grid size-13 flex-none place-items-center rounded-2xl bg-fill"><Item id={next.id} scale={2} shade /></span>
            <div className="min-w-0 flex-1">
              <div className="truncate">Next: {nameOf(next.id)}</div>
              <div role="progressbar" aria-label={`Until ${nameOf(next.id)}`} aria-valuenow={Math.round(next.part * 100)} className="my-1.5 h-1.5 overflow-hidden rounded-full bg-fill2"><i className="block h-full rounded-full bg-accent" style={{ width: pct(next.part) }} /></div>
              <div className="num text-[0.76rem] text-dim">{next.left.toLocaleString()} {next.left === 1 ? 'heart' : 'hearts'} to go</div>
            </div>
          </div>
        ) : <span className="text-dim">It has everything there is.</span>}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(18.5rem,1fr))] gap-x-6 gap-y-4">
        {SLOTS.map(([slot, title]) => (
          <div key={slot} role={slot === 'food' ? 'list' : 'radiogroup'} aria-label={title}>
            <div className="mb-1.5 text-dim">{title}</div>
            <div className="flex flex-wrap gap-1.5">
              {UNLOCKS.filter((u) => slotOf(u.id) === slot).map((u) => {
                const mine = have.includes(u.id);
                const label = mine ? nameOf(u.id) : `${nameOf(u.id)}, at ${u.at.toLocaleString()} hearts`;
                // Food is chosen each time it is fed.
                if (slot === 'food') return <span key={u.id} role="listitem" aria-label={label} title={label} className={`relative grid h-15 min-w-14 place-items-center rounded-2xl px-2 ${mine ? 'bg-fill' : 'bg-fill/50'}`}><Item id={u.id} scale={2} shade={!mine} />{!mine && <LockSimple size={12} weight="fill" className="absolute right-1.5 bottom-1.5 text-dim" />}</span>;
                const on = mine && c[slot] === u.id;
                return (
                  <button key={u.id} role="radio" aria-checked={on} aria-label={label} title={label} disabled={!mine} onClick={() => patch({ companion: { [slot]: on ? null : u.id } })} className={`relative grid h-15 min-w-14 place-items-center rounded-2xl px-2 transition-colors ${on ? 'bg-fill2 shadow-[inset_0_0_0_2px_rgb(var(--accent))]' : mine ? 'bg-fill hover:bg-fill2' : 'bg-fill/50'}`}>
                    <Item id={u.id} scale={2} shade={!mine} />
                    {!mine && <LockSimple size={12} weight="fill" className="absolute right-1.5 bottom-1.5 text-dim" />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function CatPage() {
  const s = useSettings();
  const c = s.companion;
  const b = bind('companion', s);
  const set = (v: Partial<typeof c>) => patch({ companion: v });
  const id = catFor(c.character, resolve(s).theme.companion);
  const cat = sheet.characters.find((x) => x.id === id)!;
  const days = bond.use();
  const fit = outfit(c, days && unlocked(total(days)));
  const [hover, setHover] = useState<string | null>(null);
  const [fed, setFed] = useState(0);
  const [food, setFood] = useState<Thing>('kibble');
  const meal = useMeal(fed, () => setFed(0));
  useEvent<Thing>('companion:feed', useCallback((f) => (setFood(f), setFed(Date.now())), []));
  return (
    <>
      <div className="mt-9 mb-6 grid grid-cols-[minmax(0,2fr)_minmax(0,3.3fr)] gap-6">
        <div className="flex min-h-100 flex-col">
          <label className="flex items-center gap-2">
            <Editable key={id} label="Its name" value={c.name || cat.name} onCommit={(name) => set({ name: name.trim() === cat.name ? '' : name.trim() })} className="max-w-60 text-[1.75rem] leading-tight font-[420] [field-sizing:content]" />
            <PencilSimple size={17} className="text-dim" />
          </label>
          <span className="text-dim">{cat.breed}</span>
          <div className="grid flex-1 place-items-center overflow-hidden pt-8"><Sprite id={id} anim={meal?.anim ?? 'idle'} scale={9} flip wear={fit.wear} thing={meal && meal.level !== null && food} level={meal?.level ?? 0} /></div>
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
              <Chip on={c.gravity} act={() => set({ gravity: !c.gravity })}>Gravity</Chip>
              <Chip on={c.naps} act={() => set({ naps: !c.naps })}>Naps</Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2" role="radiogroup" aria-label="Size" data-line="Size">
                <span className="mr-2 text-dim">Size</span>
                {SIZES.map((x) => <Chip key={x.id} one on={c.size === x.id} act={() => set({ size: x.id })}>{x.name}</Chip>)}
              </div>
              <div className="ml-auto flex gap-2">
                <Chip on={c.tells} act={() => set({ tells: !c.tells })}>Tells me who messaged</Chip>
                <button className="btn !px-4 font-[450]" disabled={!c.enabled} onClick={feed}>Feed</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Things name={c.name || cat.name} />
      <Group title="More" note={`${c.gravity ? 'Pick it up and it drops to the bottom of the screen where you let go.' : 'Gravity is off, so it stays wherever you put it, in the air too.'} Click to pet it, or right-click it to bring out the food, and drag one to the floor. It works while you focus and celebrates when you finish.${c.tells && !s.notifications.enabled ? ' To know who messaged it needs notifications, which are off.' : ''}`}>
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
