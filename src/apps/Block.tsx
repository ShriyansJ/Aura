import { useState } from 'react';
import { Plus, Prohibit, X } from '@phosphor-icons/react';
import { site } from '../lib/site';
import { patch, blocked, useSettings } from '../lib/store';
import { Toggle } from '../ui/controls';
import { Frame, Start } from '../ui/Frame';
import { bind, Group } from '../settings/parts';

export interface Slot {
  days: number[];
  from: string;
  to: string;
}
const IDEAS = ['youtube.com', 'instagram.com', 'tiktok.com', 'reddit.com', 'x.com', 'facebook.com', 'twitch.tv', 'netflix.com'];
/** Monday first, as Sunday-is-0 numbers. */
const DAYS = [1, 2, 3, 4, 5, 6, 0];
const dayName = (d: number, style: 'narrow' | 'long') => new Intl.DateTimeFormat(undefined, { weekday: style }).format(new Date(2024, 0, 7 + d));

export function blockText(b: { active: boolean; why: string | null; until: string | null }) {
  if (!b.active) return 'Nothing is blocked right now';
  return b.why === 'focus' ? 'Blocked until your focus session ends' : b.why === 'schedule' ? `Blocked until ${b.until}` : 'Blocked until you switch it off';
}

export default function Block() {
  const s = useSettings();
  const c = s.blocking as unknown as { enabled: boolean; now: boolean; focus: boolean; sites: string[]; schedule: Slot[] };
  const state = blocked.use();
  const b = bind('blocking', s);
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const set = (p: Partial<typeof c>) => patch({ blocking: p });
  const add = (t: string) => {
    const all = t.split(/[\s,]+/).filter(Boolean).map(site);
    setBad(all.includes(null) || !all.length);
    const good = all.filter((x): x is string => !!x);
    if (!good.length) return;
    set({ sites: [...new Set([...c.sites, ...good])].sort() });
    setText('');
  };
  if (!c.enabled)
    return (
      <Frame title="Website blocking">
        <Start icon={<Prohibit size={46} weight="duotone" />} title="Keep distracting sites closed" action={<button className="btn primary" onClick={() => set({ enabled: true })}>Allow</button>}>
          While a block is on, AURA changes the Windows proxy setting for your account so browsers refuse the sites you list. Everything else connects straight to the internet as before, and nothing you visit passes through AURA. Your old setting comes back when the block ends or AURA closes.
        </Start>
      </Frame>
    );
  const ideas = IDEAS.filter((i) => !c.sites.includes(i));
  return (
    <Frame title="Website blocking">
      <div className="h-full overflow-auto px-6 pt-1 pb-6">
        <section className={`mb-6 flex items-center gap-4 rounded-2xl px-5 py-4 transition-colors ${state.active ? 'bg-accent text-(--on-accent)' : 'bg-fill'}`}>
          <Prohibit size={30} weight={state.active ? 'fill' : 'regular'} className="flex-none" />
          <div className="min-w-0 flex-1" role="status"><div className="text-[1.02rem] font-[450]">{blockText(state)}</div><div className={state.active ? 'opacity-80' : 'text-dim'}>{state.problem ?? (c.sites.length ? `${c.sites.length} ${c.sites.length === 1 ? 'site' : 'sites'} listed. Pages already open may need a reload.` : 'Add a site below first.')}</div></div>
          {(c.now || !state.active) && <button className={`btn ${state.active ? '!bg-black/15' : 'primary'}`} disabled={!c.sites.length} onClick={() => set({ now: !c.now })}>{c.now ? 'Stop blocking' : 'Block now'}</button>}
        </section>

        <section className="mb-7">
          <h3 className="mb-2 text-[0.95rem] font-[450]">Sites</h3>
          <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), add(text))}>
            <input className="field" aria-label="Site to block" aria-invalid={bad} placeholder="example.com" value={text} onChange={(e) => (setText(e.target.value), setBad(false))} />
            <button className="btn primary"><Plus size={15} /> Add</button>
          </form>
          {bad && <p role="alert" className="pt-1.5 text-dim">Type an address such as example.com. Its other pages and subdomains are included.</p>}
          <ul className="flex flex-wrap gap-1.5 pt-3">
            {c.sites.map((x) => <li key={x}><button className="btn" aria-label={`Stop blocking ${x}`} onClick={() => set({ sites: c.sites.filter((y) => y !== x) })}>{x} <X size={12} /></button></li>)}
          </ul>
          {ideas.length > 0 && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-dim">{ideas.map((i) => <button key={i} className="inline-flex items-center gap-1 hover:text-ink" aria-label={`Add ${i}`} onClick={() => add(i)}><Plus size={11} />{i}</button>)}</div>}
        </section>

        <Group title="When">
          {b.toggle('focus', 'During focus sessions', 'Ends with the session, and breaks are free.')}
          {c.schedule.map((t, i) => {
            const change = (p: Partial<Slot>) => set({ schedule: c.schedule.map((x, k) => (k === i ? { ...x, ...p } : x)) });
            return (
              <div key={i} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="flex gap-1" role="group" aria-label="Days">
                  {DAYS.map((d) => {
                    const on = t.days.includes(d);
                    return <button key={d} aria-pressed={on} aria-label={dayName(d, 'long')} className={`size-7.5 rounded-full text-[0.78rem] transition-colors ${on ? 'bg-accent text-(--on-accent)' : 'bg-fill text-dim hover:bg-fill2'}`} onClick={() => change({ days: on ? t.days.filter((x) => x !== d) : [...t.days, d] })}>{dayName(d, 'narrow')}</button>;
                  })}
                </div>
                <div className="num flex items-center gap-2"><input type="time" className="field !w-28" aria-label="From" value={t.from} onChange={(e) => e.target.value && change({ from: e.target.value })} />to<input type="time" className="field !w-28" aria-label="To" value={t.to} onChange={(e) => e.target.value && change({ to: e.target.value })} /></div>
                <button className="icon-btn sm ml-auto" aria-label="Delete these hours" onClick={() => set({ schedule: c.schedule.filter((_, k) => k !== i) })}><X size={14} /></button>
              </div>
            );
          })}
          <div className="py-2.5"><button className="btn" onClick={() => set({ schedule: [...c.schedule, { days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' }] })}><Plus size={14} /> Add hours</button></div>
        </Group>
        <div className="flex items-center justify-between gap-6 border-t border-line pt-3"><div><div>Allow AURA to block sites</div><div className="max-w-[58ch] text-[0.76rem] text-dim">Off puts the Windows proxy setting back at once. Browsers set to their own proxy, and some VPNs, are not affected by blocking.</div></div><Toggle label="Allow AURA to block sites" on={c.enabled} onChange={(enabled) => set({ enabled, now: false })} /></div>
      </div>
    </Frame>
  );
}
