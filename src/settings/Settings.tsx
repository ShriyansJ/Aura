import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { AppWindow, Bell, Cat, ChatCircle, CirclesFour, Cube, Desktop as DesktopIcon, DiscordLogo, GameController, Gauge, GearSix, Info, Image as ImageIcon, MusicNote, PaintBrush, Palette, PencilSimple, Plus, PuzzlePiece, Toolbox, Trash, Waveform, type Icon } from '@phosphor-icons/react';
import sheet from '../../shared/companions.json';
import { boot, call, fileUrl, report, run } from '../lib/bridge';
import { monitors, patch, useEvent, useRecords, useSettings } from '../lib/store';
import { resolve, themes, type DisplayFace } from '../theme/theme';
import { Segmented, Toggle } from '../ui/controls';
import { Frame } from '../ui/Frame';
import { Tools } from './tools';
import { tools } from '../apps/tools';
import type { Power } from '../apps/Quick';
import { Sprite } from '../surfaces/Companion';
import type { WidgetRow } from '../surfaces/Desktop';
import { widgets } from '../widgets/registry';
import { clockStyles } from '../widgets/time';
import { PlacePicker } from '../widgets/weather';
import { Discord, Messages, Music, Notifications } from './connections';
import { applyTheme, Materials, Themes, Thumb, Wallpapers } from './gallery';
import { bind, Group, Line, MonitorPick, pct, px } from './parts';

const TIMES = (n: number) => `${n.toFixed(2).replace(/0$/, '')}x`;

function General() {
  const s = useSettings();
  const b = bind('general', s);
  return (
    <>
      <Group>
        {b.toggle('launchAtStartup', 'Start with Windows', 'Adds AURA to your startup apps. It opens quietly in the tray.')}
        {b.toggle('autoHideTaskbar', 'Auto-hide the Windows taskbar', "Turns on the taskbar's own auto-hide, so the dock has the edge to itself. Your previous setting is saved and comes back when this is off.")}
        {b.toggle('hour24', '24-hour clock')}
        {b.toggle('reducedMotion', 'Reduce motion', 'Turns off movement and desktop effects. AURA also follows the Windows setting.')}
      </Group>
      <Group title="Weather" note="Uses Open-Meteo, which needs no account. Only the city you choose is sent, rounded to about a kilometre.">
        <Line name="City" about={s.weather.place ?? 'Not set'}><div className="w-64"><PlacePicker /></div></Line>
        <Line name="Units"><Segmented label="Units" value={s.weather.fahrenheit ? 'f' : 'c'} options={[{ id: 'c', name: 'Celsius' }, { id: 'f', name: 'Fahrenheit' }]} onChange={(v) => patch({ weather: { fahrenheit: v === 'f' } })} /></Line>
      </Group>
      <Group title="Configuration" note="Exports your look and widget layout. Notes, tasks and habits stay on this PC, and dock pins are never imported from a file.">
        <Line name="Back up or move your setup">
          <div className="flex gap-2">
            <button className="btn" onClick={() => void save({ defaultPath: 'aura-config.json', filters: [{ name: 'JSON', extensions: ['json'] }] }).then((path) => path ? call('config_export', { path }) : undefined).catch(report)}>Export</button>
            <button className="btn" onClick={() => void open({ filters: [{ name: 'JSON', extensions: ['json'] }] }).then((path) => path ? call('config_import', { path }) : undefined).catch(report)}>Import</button>
          </div>
        </Line>
        <Line name="Reset all settings" about="Widgets, notes and history are kept."><Confirm label="Reset" act={() => run('settings_reset')} /></Line>
      </Group>
    </>
  );
}

function Confirm({ label, act }: { label: string; act: () => void }) {
  const [sure, set] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => set(false), 4000);
    return () => clearTimeout(t);
  }, [sure]);
  return <button className={`btn ${sure ? 'primary' : ''}`} onClick={() => (sure ? (act(), set(false)) : set(true))}>{sure ? `Click again to ${label.toLowerCase()}` : label}</button>;
}

const faces: { id: DisplayFace; name: string }[] = [{ id: 'lexend', name: 'Lexend' }, { id: 'fraunces', name: 'Fraunces' }, { id: 'pixel', name: 'Pixel' }, { id: 'wide', name: 'Wide' }];
function Appearance() {
  const s = useSettings();
  const look = resolve(s);
  const b = bind('appearance', s);
  const swatches = [...new Set(themes.map((t) => t.accent))];
  return (
    <>
      <Group title="Accent" note="Lightened or darkened as needed so it always reads on your panels.">
        <div className="flex flex-wrap items-center gap-2 py-3">
          <button className={`btn ${s.appearance.accent ? '' : 'primary'}`} onClick={() => patch({ appearance: { accent: null } })}>From theme</button>
          {swatches.map((c) => <button key={c} aria-label={`Accent ${c}`} aria-pressed={s.appearance.accent === c} onClick={() => patch({ appearance: { accent: c } })} className={`size-7 rounded-full transition-transform hover:scale-110 ${s.appearance.accent === c ? 'shadow-[0_0_0_2px_rgb(var(--tint)),0_0_0_4px_rgb(var(--text))]' : ''}`} style={{ background: c }} />)}
          <label className="btn relative overflow-hidden">Custom<input type="color" className="absolute inset-0 size-full opacity-0" value={s.appearance.accent ?? look.accent} onChange={(e) => patch({ appearance: { accent: e.target.value } })} /></label>
        </div>
      </Group>
      <Group>
        {b.slider('radius', 'Corner radius', 0, 36, 1, px, look.radius)}
        {b.slider('scale', 'Text size', 0.85, 1.3, 0.05, pct)}
        <Line name="Display typeface" about="For clocks, numbers and headings."><Segmented label="Typeface" value={look.display} options={faces} onChange={(display) => patch({ appearance: { display } })} /></Line>
        <Line name="Default clock style"><Segmented label="Clock style" value={look.clock} options={clockStyles} onChange={(clock) => patch({ appearance: { clock } })} /></Line>
      </Group>
      <button className="btn" onClick={() => patch({ appearance: { accent: null, radius: null, display: null, clock: null, scale: 1 } })}>Use the theme's own look</button>
    </>
  );
}

function DesktopPage() {
  const s = useSettings();
  const b = bind('desktop', s);
  const all = monitors.use();
  const fx = resolve(s).theme.effect;
  return (
    <>
      <Group>
        <Line name="Arrange the desktop" about="Move, resize, add and remove widgets. Press Esc when you are done."><button className="btn primary" onClick={() => run('desktop_edit', { on: true })}><PencilSimple /> Edit desktop</button></Line>
        {b.toggle('enabled', 'Show widgets')}
        {b.toggle('allowOverlap', 'Allow overlapping widgets', 'Off means a dropped widget moves to the nearest free space.')}
        {b.slider('snap', 'Snap to grid', 1, 32, 1, px)}
      </Group>
      <Group title="Effects" note={fx === 'none' ? 'The current theme has no moving effect.' : `The current theme adds ${fx}. Clicks pass straight through.`}>
        {b.toggle('effects', 'Desktop effects')}
        {b.slider('effectsDensity', 'Amount', 0.1, 1, 0.05, pct)}
      </Group>
      <Group title="Displays" note="Each display keeps its own widgets and wallpaper. A display that is unplugged gets its layout back when it returns.">
        {all.map((m) => {
          const on = s.monitors[m.key]?.desktop?.enabled ?? s.desktop.enabled;
          return <Line key={m.key} name={`${m.name}${m.primary ? ' (main)' : ''}`} about={`${m.w} by ${m.h} at ${Math.round(m.scale * 100)}%`}><Toggle label={`Widgets on ${m.name}`} on={on} onChange={(enabled) => patch({ monitors: { [m.key]: { desktop: { enabled } } } })} /></Line>;
        })}
      </Group>
    </>
  );
}

function Widgets() {
  const all = monitors.use();
  const { rows, put, remove } = useRecords<WidgetRow>('widget');
  const primary = all.find((m) => m.primary);
  const [to, setTo] = useState<string | null>(null);
  const target = to ?? primary?.key ?? '';
  return (
    <>
      {all.length > 1 && <Line name="Add to"><Segmented label="Display" value={target} options={all.map((m) => ({ id: m.key, name: m.name }))} onChange={setTo} /></Line>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4">
        {Object.entries(widgets).map(([kind, d]) => {
          const n = rows?.filter((r) => r.kind === kind).length ?? 0;
          return (
            <div key={kind} className="flex items-center gap-3 border-b border-line py-2.5">
              <d.icon size={28} weight="duotone" className="flex-none text-accent" />
              <div className="min-w-0 flex-1"><div>{d.title}{n > 0 && <span className="text-dim"> ({n})</span>}</div><div className="truncate text-[0.74rem] text-dim" title={d.about}>{d.about}</div></div>
              <button className="icon-btn" aria-label={`Add ${d.title}`} onClick={() => void emit('widget:add', { kind, monitor: target })}><Plus size={17} /></button>
            </div>
          );
        })}
      </div>
      <h3 className="mt-7 mb-1 text-[0.95rem] font-[450]">On your desktop</h3>
      {rows?.length === 0 && <p className="text-dim">No widgets yet. Add one above.</p>}
      <div className="divide-y divide-line">
        {rows?.map((r) => (
          <Line key={r.id} name={widgets[r.kind]?.title ?? r.kind} about={all.find((m) => m.key === r.monitor)?.name ?? 'On a display that is not connected'}>
            <div className="flex items-center gap-2"><button className="icon-btn" aria-label="Delete widget" onClick={() => remove(r.id)}><Trash size={16} /></button><Toggle label="Visible" on={!r.hidden} onChange={(v) => put({ ...r, hidden: !v })} /></div>
          </Line>
        ))}
      </div>
    </>
  );
}

function Notch() {
  const s = useSettings();
  const b = bind('notch', s);
  return (
    <>
      <Group note="Rests at the top of the screen and opens when the pointer reaches it.">
        {b.toggle('enabled', 'Show the notch')}
        <MonitorPick module="notch" />
        {b.pick('idle', 'At rest', [{ id: 'line', name: 'Thin line' }, { id: 'capsule', name: 'Small capsule' }])}
        {b.toggle('autoHide', 'Invisible at rest', 'Nothing is drawn until you point at it.')}
      </Group>
      <Group title="Contents">
        {b.toggle('showMusic', 'Music')}
        {b.toggle('showFocus', 'Focus session')}
        {b.toggle('showLyrics', 'Lyrics', 'Needs lyrics to be on under Music.')}
        {b.toggle('showDiscord', 'Discord call', 'Needs a connection under Discord.')}
        {b.toggle('showClock', 'Clock')}
      </Group>
      <Group title="Shape and movement">
        {b.slider('position', 'Position across the screen', 0, 1, 0.01, pct)}
        {b.slider('width', 'Width', 320, 720, 10, px)}
        {b.slider('height', 'Height', 52, 110, 2, px)}
        {b.slider('opacity', 'Opacity', 0.3, 1, 0.05, pct)}
        {b.pick('animation', 'Animation', [{ id: 'spring', name: 'Springy' }, { id: 'smooth', name: 'Smooth' }, { id: 'none', name: 'Instant' }])}
        {b.slider('trigger', 'Trigger depth', 1, 30, 1, px, undefined, 'How close to the top edge the pointer must get.')}
        {b.slider('collapseDelay', 'Close after', 0, 2000, 50, (n) => `${(n / 1000).toFixed(2)} s`)}
      </Group>
    </>
  );
}

function AppPicker() {
  const [list, set] = useState<{ title: string; target: string }[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => void call<any>('apps_list').then(set, report), []);
  const hits = list?.filter((a) => a.title.toLowerCase().includes(q.toLowerCase())) ?? [];
  const pin = (target: string, title: string) => void call('dock_pin', { target, title }).catch(report);
  const browse = (directory: boolean) => void open({ directory }).then((p) => p && pin(p, '')).catch(report);
  return (
    <div className="py-3">
      <div className="mb-2 flex gap-2">
        <input className="field !w-64" aria-label="Search installed apps" placeholder="Search installed apps" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" onClick={() => browse(false)}>Choose a file</button>
        <button className="btn" onClick={() => browse(true)}>Choose a folder</button>
      </div>
      <div className="menu h-56 overflow-auto !px-0">
        {!list && <p className="p-2 text-dim">Reading installed apps</p>}
        {hits.slice(0, 80).map((a) => <button key={a.target} onClick={() => pin(a.target, a.title)}><AppIcon target={a.target} /><span className="truncate">{a.title}</span><Plus className="ml-auto text-dim" /></button>)}
      </div>
    </div>
  );
}
function AppIcon({ target }: { target: string }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    call<string>('icon_for', { target }).then((p) => live && set(fileUrl(p)), () => {});
    return () => void (live = false);
  }, [target]);
  return src ? <img src={src} alt="" className="size-5.5" /> : <span className="size-5.5 rounded bg-fill2" />;
}

function Dock() {
  const s = useSettings();
  const b = bind('dock', s);
  const look = resolve(s);
  return (
    <>
      <Group note="Drag icons to reorder them. Right-click for windows and options, middle-click for a new window, or drop a file on the dock to pin it.">
        {b.toggle('enabled', 'Show the dock')}
        <MonitorPick module="dock" />
        {b.pick('edge', 'Position', [{ id: 'bottom', name: 'Bottom' }, { id: 'left', name: 'Left' }, { id: 'right', name: 'Right' }, { id: 'top', name: 'Top' }])}
        {b.pick('layer', 'Stays', [{ id: 'top', name: 'Above windows' }, { id: 'desktop', name: 'On the desktop' }])}
        {b.toggle('autoHide', 'Hide until the pointer reaches the edge')}
        {b.toggle('showRunning', 'Show running apps that are not pinned')}
        {b.toggle('showClock', 'Show the time')}
      </Group>
      <Group title="Size and feel">
        {b.slider('iconSize', 'Icon size', 28, 80, 1, px)}
        {b.slider('gap', 'Spacing', 0, 24, 1, px)}
        {b.slider('padding', 'Padding', 4, 20, 1, px)}
        {b.slider('margin', 'Distance from the edge', 0, 40, 1, px)}
        {b.slider('magnify', 'Magnification', 1, 2, 0.05, TIMES)}
        {b.slider('speed', 'Animation speed', 0.4, 2.5, 0.1, TIMES)}
        {b.slider('opacity', 'Opacity', 0, 1, 0.01, pct, look.material.opacity)}
        {b.slider('blur', 'Blur', 0, 60, 1, px, look.material.blur)}
      </Group>
      <Group title="Add to the dock"><AppPicker /></Group>
    </>
  );
}

function CompanionPage() {
  const s = useSettings();
  const b = bind('companion', s);
  const current = s.companion.character ?? resolve(s).theme.companion;
  const [hover, setHover] = useState<string | null>(null);
  return (
    <>
      <div className="mb-5 grid grid-cols-5 gap-2">
        {sheet.characters.map((c) => (
          <button key={c.id} aria-pressed={current === c.id} onPointerEnter={() => setHover(c.id)} onPointerLeave={() => setHover(null)} onClick={() => patch({ companion: { character: c.id } })} className={`grid justify-items-center rounded-xl pt-1 pb-2 transition-colors ${current === c.id ? 'bg-fill2 shadow-[0_0_0_2px_rgb(var(--accent))]' : 'hover:bg-fill'}`}>
            <Sprite id={c.id} anim={hover === c.id ? 'celebrate' : current === c.id ? 'pet' : 'sit'} scale={1.5} />
            <span>{c.name}</span><span className="text-[0.72rem] text-dim capitalize">{c.species}</span>
          </button>
        ))}
      </div>
      {s.companion.character && <button className="btn mb-4" onClick={() => patch({ companion: { character: null } })}>Let the theme choose</button>}
      <Group note="Drag it anywhere, or click to pet it. It works while you focus and celebrates when you finish.">
        {b.toggle('enabled', 'Show the companion')}
        <MonitorPick module="companion" />
        {b.pick('layer', 'Stays', [{ id: 'top', name: 'Above windows' }, { id: 'desktop', name: 'On the desktop' }])}
        {b.pick('size', 'Size', [{ id: 2, name: 'Small' }, { id: 3, name: 'Medium' }, { id: 4, name: 'Large' }] as any)}
        {b.toggle('wander', 'Walk around')}
        {b.toggle('followCursor', 'Follow the pointer')}
        {b.slider('frequency', 'Liveliness', 0.1, 1, 0.05, pct)}
        {b.toggle('speech', 'Speech bubbles')}
        <Line name="Put it back" about="Returns it to its spot on the dock."><button className="btn" onClick={() => { patch({ monitors: Object.fromEntries(Object.entries(s.monitors).filter(([, v]: any) => v.companion).map(([k]) => [k, { companion: null }])) }); setTimeout(() => run('surfaces_reconcile'), 200); }}>Reset position</button></Line>
      </Group>
    </>
  );
}

function Gaming() {
  const s = useSettings();
  const b = bind('gaming', s);
  return (
    <>
      <Group note="Starts when an app fills the whole screen, and ends when it stops. In games AURA never takes clicks or keys.">
        {b.toggle('auto', 'Turn on automatically')}
        {b.pick('notch', 'Notch during games', [{ id: 'compact', name: 'Small, click-through' }, { id: 'hide', name: 'Hidden' }])}
        {b.slider('opacity', 'Notch opacity', 0.2, 1, 0.05, pct)}
        {b.pick('notifications', 'Notifications during games', [{ id: 'hide', name: 'Hold back' }, { id: 'priority', name: 'Priority only' }, { id: 'all', name: 'Show' }], 'Held back ones are kept in the list. Shown ones ignore the mouse.')}
        {b.toggle('call', 'Discord call in the notch', 'Shows who is speaking and whether you are muted.')}
        {b.toggle('hideDock', 'Hide the dock')}
        {b.toggle('hideCompanion', 'Hide the companion')}
      </Group>
      <p className="mb-6 max-w-[62ch] text-dim">Works over borderless and windowed fullscreen. Exclusive fullscreen games draw over everything, so nothing can appear on top of them.</p>
      <PowerPlan />
    </>
  );
}

/** Shown under Gaming and Performance, since people look for it in both. */
function PowerPlan() {
  const s = useSettings();
  const b = bind('performance', s);
  const [p, set] = useState<Power | null>(null);
  useEffect(() => void call<{ power: Power }>('quick_get').then((q) => set(q.power), report), []);
  useEvent<Power>('power:changed', set);
  return (
    <Group title="Power plan" note="Switches Windows to its high performance plan and back to yours afterwards.">
      {p && !p.available ? <Line name="Not available" about="This PC has no high performance plan, which is common on laptops." /> : b.pick('power', 'High performance', [{ id: 'off', name: 'Never' }, { id: 'games', name: 'In games' }, { id: 'on', name: 'Always' }], p?.active ? 'In use now.' : undefined)}
    </Group>
  );
}

const UTILITIES = ['quick', 'storage', 'apps', 'record', 'block'];
function System() {
  return (
    <>
      <Group title="Utilities">
        {tools.filter((t) => UTILITIES.includes(t.id)).map((t) => <Line key={t.id} icon={t.icon} name={t.name} about={t.about}><button className="btn" onClick={() => run('tool_open', { id: t.id })}>Open</button></Line>)}
      </Group>
      <Group title="Changes to Windows" note="AURA records the original value before it changes anything: your wallpaper, the taskbar's auto-hide, the startup entry, the power plan and the proxy setting used for website blocking.">
        <Line name="Restore Windows" about="Puts all of those back now. Uninstalling does the same."><Confirm label="Restore" act={() => run('windows_restore')} /></Line>
      </Group>
    </>
  );
}

function Performance() {
  const s = useSettings();
  const b = bind('performance', s);
  return (
    <>
      <Group note="AURA reacts to Windows events instead of checking on a timer, so it is close to idle when nothing changes.">
        {b.toggle('pauseWhenCovered', 'Pause when covered', 'Stops widgets and effects on a display while a maximised window hides its desktop.')}
        {b.slider('effectsFps', 'Effects frame rate', 15, 60, 5, (n) => `${n} fps`)}
      </Group>
      <PowerPlan />
    </>
  );
}

function About() {
  const [info, set] = useState<{ version: string; debug: boolean } | null>(null);
  useEffect(() => void call<any>('app_info').then(set, report), []);
  return (
    <>
      <div className="display mb-1 text-4xl">AURA</div>
      <p className="mb-6 text-dim">{info && `Version ${info.version}${info.debug ? ' (development build)' : ''}`}</p>
      <Group title="Credits">
        <Line name="Wallpapers and companions" about="Made for AURA. The scenes are rendered in Blender and the companions are drawn pixel by pixel." />
        <Line name="Weather" about="Open-Meteo.com, CC BY 4.0" />
        <Line name="Image tools" about="Background removal by U²-Net (Apache 2.0). Enlarging by Real-ESRGAN (BSD 3-Clause). Both run on this PC." />
        <Line name="Drawing" about="Pen strokes by perfect-freehand (MIT)." />
        <Line name="Typefaces and icons" about="Lexend, Fraunces and Pixelify Sans under the SIL Open Font License. Phosphor Icons under MIT." />
      </Group>
    </>
  );
}

type Page = [id: string, name: string, icon: Icon, view: () => ReactNode, title?: string];
const pages: (Page | null)[] = [
  ['general', 'General', GearSix, General],
  null,
  ['themes', 'Themes', Palette, Themes],
  ['appearance', 'Appearance', PaintBrush, Appearance],
  ['wallpapers', 'Wallpapers', ImageIcon, Wallpapers],
  ['materials', 'Materials', Cube, Materials],
  null,
  ['desktop', 'Desktop', DesktopIcon, DesktopPage],
  ['widgets', 'Widgets', PuzzlePiece, Widgets],
  ['notch', 'Notch', Waveform, Notch],
  ['dock', 'Dock', AppWindow, Dock],
  ['companion', 'Companion', Cat, CompanionPage],
  null,
  ['music', 'Music', MusicNote, Music],
  ['discord', 'Discord', DiscordLogo, Discord],
  ['messages', 'Messages', ChatCircle, Messages],
  ['notifications', 'Notifications', Bell, Notifications],
  null,
  ['tools', 'Tools', Toolbox, Tools],
  ['gaming', 'Gaming', GameController, Gaming],
  ['system', 'System', CirclesFour, System],
  ['performance', 'Performance', Gauge, Performance],
  ['about', 'About', Info, About],
];

function Welcome() {
  const s = useSettings();
  const b = bind('general', s);
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col justify-center px-8 pb-6">
      <h1 className="display mb-1 text-[2.1rem] leading-tight font-[300]">Pick a place to start</h1>
      <p className="mb-5 text-dim">Your desktop changes as you choose. Everything can be changed later, and your current wallpaper is saved.</p>
      <div className="mb-5 grid grid-cols-6 gap-2.5">
        {themes.map((t) => (
          <button key={t.id} aria-pressed={s.theme === t.id} onClick={() => applyTheme(t)} className="group text-left">
            <Thumb id={t.wallpaper} className={`aspect-4/3 rounded-lg transition-shadow ${s.theme === t.id ? 'shadow-[0_0_0_2.5px_rgb(var(--accent))]' : 'group-hover:shadow-[0_0_0_2px_rgb(var(--text)/.5)]'}`} />
            <span className={`mt-1 block truncate text-[0.74rem] ${s.theme === t.id ? 'text-accent' : 'text-dim'}`}>{t.name}</span>
          </button>
        ))}
      </div>
      <div className="mb-6 divide-y divide-line">
        {b.toggle('autoHideTaskbar', 'Auto-hide the Windows taskbar', 'Gives the dock the bottom edge. Turn it off to put the taskbar back.')}
        {b.toggle('launchAtStartup', 'Start with Windows')}
      </div>
      <button className="btn primary w-fit !px-6 !py-2.5 text-[0.95rem]" onClick={() => { patch({ general: { onboarded: true } }); void getCurrentWindow().close(); }}>Go to my desktop</button>
    </div>
  );
}

export default function Settings() {
  const s = useSettings();
  const [page, setPage] = useState(boot.page && pages.some((p) => p?.[0] === boot.page) ? boot.page : 'themes');
  useEvent<string>('settings:page', useCallback((p) => setPage(p), []));
  const found = pages.find((p) => p?.[0] === page) as Page;
  const View = found[3];
  const welcome = !s.general.onboarded;
  return (
    <Frame>
      {welcome ? (
        <div className="size-full overflow-auto"><Welcome /></div>
      ) : (
        <div className="flex h-full">
          <nav aria-label="Settings" className="flex w-52 flex-none flex-col overflow-auto border-r border-line px-2.5 pt-4 pb-3">
            <div className="display mb-3 px-2.5 text-lg" data-tauri-drag-region>AURA</div>
            {pages.map((p, i) => {
              if (!p) return <i key={i} className="my-1.5 h-px flex-none" />;
              const I = p[2];
              const on = p[0] === page;
              return <button key={p[0]} aria-current={on ? 'page' : undefined} onClick={() => setPage(p[0])} className={`flex h-7.5 flex-none items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors ${on ? 'bg-fill2' : 'text-dim hover:bg-fill hover:text-ink'}`}><I size={17} weight={on ? 'fill' : 'regular'} className={on ? 'text-accent' : ''} />{p[1]}</button>;
            })}
          </nav>
          <main key={page} className="mt-10 min-w-0 flex-1 overflow-auto px-9 pt-1 pb-10">
            <div className="mx-auto max-w-3xl animate-[fade_.25s]">
              <h1 className="display mb-4 text-[1.7rem] leading-tight font-[300]">{found[1]}</h1>
              <View />
            </div>
          </main>
        </div>
      )}
    </Frame>
  );
}
