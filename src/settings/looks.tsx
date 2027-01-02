import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CaretLeft, CaretRight, Plus } from '@phosphor-icons/react';
import art from '../../shared/cursor.json';
import { report } from '../lib/bridge';
import { monitors, patch, useRecords, useSettings } from '../lib/store';
import type { WidgetRow } from '../surfaces/Desktop';
import { applyTheme } from '../theme/apply';
import { usePaper } from '../theme/useLook';
import { cssVars, effectOf, followsPaper, isLive, materials, resolve, themes, type Effect, type MaterialKind, type Theme } from '../theme/theme';
import { Toggle } from '../ui/controls';
import { Sprite } from '../ui/Sprite';
import { addWidget } from '../widgets/add';
import { Thumb, useLibrary, WallpaperTile } from './gallery';
import { Group, Line } from './parts';

const SIZES = [{ id: 32, name: 'Small' }, { id: 38, name: 'Medium' }, { id: 48, name: 'Large' }];
const MATERIALS: MaterialKind[] = ['frosted', 'clear', 'dark', 'metallic', 'champagne', 'pearl', 'blush', 'aurora', 'neon'];
const ON_DESKTOP = [{ kind: 'clock', name: 'Clock' }, { kind: 'music', name: 'Music' }, { kind: 'tasks', name: 'Today' }, { kind: 'photos', name: 'Board', config: { style: 'board' } }];
const MOVES: { id: Effect; name: string }[] = [{ id: 'dust', name: 'Calm' }, { id: 'rain', name: 'Rain' }, { id: 'snow', name: 'Snow' }, { id: 'fog', name: 'Fog' }, { id: 'fireflies', name: 'Fireflies' }, { id: 'petals', name: 'Petals' }];
/** Clears the sliders too, so a material looks as its button promises. */
const pure = { opacity: null, blur: null, saturation: null, brightness: null, border: null, shadow: null };

function Pill({ on, act, one, title, children }: { on: boolean; act: () => void; one?: boolean; title?: string; children: ReactNode }) {
  return <button {...(one ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })} title={title} onClick={act} className={`btn !px-4 font-[450] ${on ? 'primary' : ''}`}>{children}</button>;
}
function Row({ name, one, children }: { name: string; one?: boolean; children: ReactNode }) {
  return (
    <div data-line={name} className="flex items-start gap-4" role={one ? 'radiogroup' : 'group'} aria-label={name}>
      <h2 className="flex min-h-11 w-36 flex-none items-center text-[1.08rem] font-[420]">{name}</h2>
      <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function LookCard({ t, on, pick }: { t: Theme; on: boolean; pick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  // Opens on the look in use.
  useEffect(() => void (on && ref.current?.parentElement?.scrollTo({ left: ref.current.offsetLeft - 40 })), []);
  return (
    <button ref={ref} aria-pressed={on} onClick={pick} className={`group relative aspect-[7/5] w-62 flex-none snap-start overflow-hidden rounded-2xl text-left text-white ${on ? 'outline-2 outline-offset-3 outline-white' : ''}`}>
      <Thumb id={t.wallpaper} className="absolute inset-0 transition-transform duration-700 ease-out group-hover:scale-105" />
      <i className="absolute inset-0 bg-linear-to-t from-black/85 via-black/15 via-45% to-transparent" />
      <i className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_rgb(255_255_255/.14),inset_0_1px_0_rgb(255_255_255/.22)]" />
      <span className="absolute bottom-4 left-4.5 text-[0.95rem] font-[420]">{t.name}</span>
      <span className="absolute right-2 bottom-0"><Sprite id={t.companion} anim="sit" scale={2} flip /></span>
    </button>
  );
}

function Looks({ keep }: { keep: boolean }) {
  const s = useSettings();
  const ref = useRef<HTMLDivElement>(null);
  const [end, setEnd] = useState({ left: true, right: false });
  const look = () => {
    const e = ref.current!;
    setEnd({ left: e.scrollLeft < 8, right: e.scrollLeft + e.clientWidth > e.scrollWidth - 8 });
  };
  useEffect(look, []);
  const go = (d: number) => ref.current!.scrollBy({ left: d * ref.current!.clientWidth * 0.7, behavior: 'smooth' });
  return (
    // Runs off the right-hand side of the window.
    <div className="relative -ml-3.5" style={{ marginRight: 'min(-2.5rem, calc((100% - 100vw) / 2))' }}>
      <div ref={ref} onScroll={look} role="group" aria-label="Looks" className="flex snap-x scroll-px-2 gap-4 overflow-x-auto px-1.5 py-2 [scrollbar-width:none]">
        {themes.map((t) => <LookCard key={t.id} t={t} on={s.theme === t.id && !followsPaper(s)} pick={() => applyTheme(t, keep)} />)}
        <i className="w-6 flex-none" />
      </div>
      {!end.left && <button className="icon-btn absolute top-1/2 left-2 !size-9 -translate-y-1/2 !bg-black/70 !text-white" aria-label="Earlier looks" onClick={() => go(-1)}><CaretLeft weight="bold" /></button>}
      {!end.right && <button className="icon-btn absolute top-1/2 right-4 !size-9 -translate-y-1/2 !bg-black/70 !text-white" aria-label="More looks" onClick={() => go(1)}><CaretRight weight="bold" /></button>}
    </div>
  );
}

/** The same picture Windows is given, in the same colours. */
function Pointer({ id, a, b }: { id: string; a: string; b: string }) {
  const cells = (rows: string[], ch: string, grow = 0) => rows.flatMap((r, y) => [...r].map((c, x) => (ch === '*' ? c !== '.' : c === ch) && <rect key={`${x}-${y}`} x={x + 0.5 - grow} y={y + 0.5 - grow} width={1 + grow * 2} height={1 + grow * 2} />));
  return (
    <svg viewBox="0 0 12 16" className="h-8" aria-hidden>
      <linearGradient id={`c-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="15"><stop stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient>
      <g fill="#17121c">{cells(art.arrow, '*', 0.5)}</g>
      <g fill="#f7f4fb">{cells(art.arrow, 'o', 0.02)}</g>
      <g fill={`url(#c-${id})`}>{cells(art.arrow, '#', 0.02)}</g>
    </svg>
  );
}

function Pointers() {
  const s = useSettings();
  const c = s.cursor;
  const [making, setMaking] = useState(false);
  const set = (v: Partial<typeof c>) => patch({ cursor: v });
  const box = (on: boolean) => `grid h-11 w-11 place-items-center rounded-2xl bg-fill transition-colors hover:bg-fill2 ${on ? 'outline-2 outline-offset-2 outline-white' : ''}`;
  return (
    <Row name="Cursor" one>
      <Pill one on={!c.style} act={() => set({ style: null })} title="The pointer set in Windows">Yours</Pill>
      {art.styles.map((x) => <button key={x.id} role="radio" aria-checked={c.style === x.id} aria-label={x.name} title={x.name} className={box(c.style === x.id)} onClick={() => set({ style: x.id })}><Pointer id={x.id} a={x.a} b={x.b} /></button>)}
      <button role="radio" aria-checked={c.style === 'own'} aria-label="Your own colours" title="Your own colours" className={box(c.style === 'own')} onClick={() => set({ style: 'own' })}><i className="size-6 rounded-full" style={{ background: `linear-gradient(135deg, ${c.a}, ${c.b})` }} /></button>
      <button className="btn !px-4 font-[450]" aria-expanded={making} onClick={() => { setMaking(!making); if (!making) set({ style: 'own' }); }}>Make your own</button>
      {making && (
        <div className="flex w-full items-center gap-3 pt-1">
          {(['a', 'b'] as const).map((k) => (
            <label key={k} className="btn relative overflow-hidden"><i className="size-4 rounded-full" style={{ background: c[k] }} />{k === 'a' ? 'Top colour' : 'Bottom colour'}<input type="color" aria-label={k === 'a' ? 'Top colour' : 'Bottom colour'} className="absolute inset-0 size-full opacity-0" value={c[k]} onChange={(e) => set({ [k]: e.target.value, style: 'own' })} /></label>
          ))}
          <Pointer id="own" a={c.a} b={c.b} />
        </div>
      )}
    </Row>
  );
}

function OnDesktop() {
  const s = useSettings();
  const { rows, put } = useRecords<WidgetRow>('widget');
  const m = monitors.use().find((x) => x.primary);
  const flip = (kind: string, on: boolean, config?: Record<string, unknown>) => {
    if (!m || !rows) return;
    const mine = rows.filter((r) => r.kind === kind && r.monitor === m.key);
    if (on) {
      for (const r of mine) if (!r.hidden) put({ ...r, hidden: true });
      return;
    }
    if (!s.desktop.enabled) patch({ desktop: { enabled: true } });
    // One that was hidden comes back with everything in it.
    if (mine.length) for (const r of mine) r.hidden && put({ ...r, hidden: false });
    else addWidget(kind, m, rows, s.desktop, config);
  };
  return (
    <Row name="On your desktop">
      {ON_DESKTOP.map((x) => {
        const on = s.desktop.enabled && !!rows?.some((r) => r.kind === x.kind && r.monitor === m?.key && !r.hidden);
        return <Pill key={x.kind} on={on} act={() => flip(x.kind, on, x.config)}>{x.name}</Pill>;
      })}
      <Pill on={s.dock.enabled} act={() => patch({ dock: { enabled: !s.dock.enabled } })}>Dock</Pill>
    </Row>
  );
}

export function LooksPage({ go }: { go: (page: string) => void }) {
  const s = useSettings();
  const paper = usePaper();
  const look = resolve(s, paper);
  const [keep, setKeep] = useState(false);
  const lib = useLibrary();
  const moving = s.desktop.effects && !s.general.reducedMotion ? effectOf(s.desktop.effect, s.wallpaper.engine, look) : 'none';
  return (
    <div className="space-y-2.5 pt-5 pb-4">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-3">
        <h1 className="text-[1.8rem] leading-tight font-[420]">One click, new PC</h1>
        <div data-line="Dock size" role="radiogroup" aria-label="Dock size" className="flex items-center gap-2">
          <span className="mr-1 text-dim">Dock size</span>
          {SIZES.map((x) => <Pill key={x.id} one on={s.dock.iconSize === x.id} act={() => patch({ dock: { iconSize: x.id } })}>{x.name}</Pill>)}
        </div>
      </header>
      <Looks keep={keep} />
      <Row name="Material" one>
        {MATERIALS.map((k) => (
          <button key={k} role="radio" aria-checked={look.kind === k} title={materials[k].about} data-material={k} onClick={() => patch({ material: { kind: k, ...pure } })} style={cssVars(resolve({ ...s, material: { ...s.material, ...pure, kind: k } }, paper)) as any} className="mat h-11 min-w-21 flex-1 px-2 text-[0.82rem] font-[450] text-ink">{materials[k].name}</button>
        ))}
      </Row>
      {isLive(s.wallpaper.engine) && (
        <Row name="Colours" one>
          <Pill one on={followsPaper(s)} act={() => patch({ appearance: { follow: true, chosenFor: null, accent: null } })} title="Changes with your live wallpaper">From my wallpaper</Pill>
          <Pill one on={!followsPaper(s)} act={() => patch({ appearance: { follow: false } })}>From the look</Pill>
        </Row>
      )}
      <OnDesktop />
      <Pointers />
      <Row name="Wallpapers">
        <Pill on={moving === 'none'} act={() => patch({ desktop: { effects: false } })} title="Nothing moves">Still</Pill>
        {MOVES.map((x) => <Pill key={x.id} on={moving === x.id} act={() => patch({ desktop: { effects: true, effect: x.id }, ...(s.general.reducedMotion && { general: { reducedMotion: false } }) })}>{x.name}</Pill>)}
        <button className="btn ml-auto !px-4 font-[450]" onClick={() => void lib.add().catch(report)}><Plus weight="bold" size={13} /> Add yours</button>
      </Row>
      <div className="-mx-3.5 grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-x-4 gap-y-3">
        {lib.list.map((w) => <WallpaperTile key={w.id} w={w} lib={lib} />)}
      </div>
      <Group title="More">
        <Line name="Keep my wallpaper when switching" about="Off means each look brings its own."><Toggle label="Keep my wallpaper when switching" on={keep} onChange={setKeep} /></Line>
        <Line name="Wallpaper options" about="Search, favourites, fit, each display, Wallpaper Engine and Lively."><button className="btn" onClick={() => go('wallpapers')}>Open</button></Line>
        <Line name="Fine-tune the glass" about="Five more materials, and sliders for blur, opacity and the rest."><button className="btn" onClick={() => go('materials')}>Open</button></Line>
        <Line name="Details" about="Accent colour, corners, typeface and clock style."><button className="btn" onClick={() => go('appearance')}>Open</button></Line>
      </Group>
    </div>
  );
}
