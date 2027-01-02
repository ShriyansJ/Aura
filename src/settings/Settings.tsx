import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { boot, call, report, run } from '../lib/bridge';
import { monitors, patch, useEvent, useRecords, useSettings } from '../lib/store';
import { effectOf, resolve, themes, type DisplayFace } from '../theme/theme';
import { Segmented, Toggle } from '../ui/controls';
import { Frame } from '../ui/Frame';
import { Tools } from './tools';
import { tools } from '../apps/tools';
import type { Power } from '../apps/Quick';
import type { WidgetRow } from '../surfaces/Desktop';
import { widgets } from '../widgets/registry';
import { clockStyles } from '../widgets/time';
import { PlacePicker } from '../widgets/weather';
import { Discord, Messages, Music, Notifications } from './connections';
import { applyTheme } from '../theme/apply';
import { Materials, Thumb, Wallpapers } from './gallery';
import { LooksPage } from './looks';
import { CatPage } from './cat';
import { FocusPage } from './focus';
import { Updates } from './updates';
import { Backups } from './backups';
import { Find, type Go } from './find';
import { AppIcon, bind, Confirm, Group, Line, MonitorPick, pct, px } from './parts';
import { SpeedCheck } from './speed';

const TIMES = (n: number) => `${n.toFixed(2).replace(/0$/, '')}x`;

function General() {
  const s = useSettings();
  const b = bind('general', s);
  return (
    <>
      <Group>
        {b.toggle('launchAtStartup', 'Start with Windows', 'Adds AURA to your startup apps. It opens quietly in the tray.')}
        <Line name="Windows taskbar" about={s.general.hideTaskbar ? 'Gone while AURA runs, so the dock has the bottom to itself. It comes back when AURA closes, or from the right-click menu of the dock.' : s.general.autoHideTaskbar ? 'Slides away until the pointer reaches the edge.' : 'Left as it is.'}>
          <Segmented label="Windows taskbar" value={s.general.hideTaskbar ? 'hide' : s.general.autoHideTaskbar ? 'auto' : 'show'} options={[{ id: 'show', name: 'Show' }, { id: 'auto', name: 'Auto-hide' }, { id: 'hide', name: 'Hide' }]} onChange={(v) => patch({ general: { hideTaskbar: v === 'hide', autoHideTaskbar: v === 'auto' } })} />
        </Line>
        {b.toggle('hour24', '24-hour clock')}
        {b.toggle('reducedMotion', 'Reduce motion', 'Turns off movement and desktop effects. AURA also follows the Windows setting.')}
      </Group>
      <Updates />
      <Group title="Weather" note="Uses Open-Meteo, which needs no account. Only the city you choose is sent, rounded to about a kilometre.">
        <Line name="City" about={s.weather.place ?? 'Not set'}><div className="w-64"><PlacePicker /></div></Line>
        <Line name="Units"><Segmented label="Units" value={s.weather.fahrenheit ? 'f' : 'c'} options={[{ id: 'c', name: 'Celsius' }, { id: 'f', name: 'Fahrenheit' }]} onChange={(v) => patch({ weather: { fahrenheit: v === 'f' } })} /></Line>
      </Group>
      <Backups />
      <Group title="Configuration" note="Exports your look and widget layout. Notes, tasks and habits stay on this PC, and dock pins are never imported from a file.">
        <Line name="Move your setup" about="To another PC, or to someone else.">
          <div className="flex gap-2">
            <button className="btn" onClick={() => void save({ defaultPath: 'aura-config.json', filters: [{ name: 'JSON', extensions: ['json'] }] }).then((path) => path ? call('config_export', { path }) : undefined).catch(report)}>Export</button>
            <button className="btn" onClick={() => void open({ filters: [{ name: 'JSON', extensions: ['json'] }] }).then((path) => path ? call('config_import', { path }) : undefined).catch(report)}>Import</button>
          </div>
        </Line>
        <Line name="Reset all settings" about="Widgets, notes and history are kept."><Confirm label="Reset" act={() => run('settings_reset')} /></Line>
      </Group>
      <Group>
        <Line name="Quit AURA" about="Closes everything and brings the Windows taskbar back."><button className="btn" onClick={() => run('app_quit')}>Quit</button></Line>
      </Group>
    </>
  );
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
  const fx = effectOf(s.desktop.effect, s.wallpaper.engine, resolve(s));
  return (
    <>
      <Group>
        <Line name="Arrange the desktop" about="Move, resize, add and remove widgets. Press Esc when you are done."><button className="btn primary" onClick={() => run('desktop_edit', { on: true })}><PencilSimple /> Edit desktop</button></Line>
        {b.toggle('enabled', 'Show widgets')}
        {b.toggle('allowOverlap', 'Allow overlapping widgets', 'Off means a dropped widget moves to the nearest free space.')}
        {b.slider('snap', 'Snap to grid', 1, 32, 1, px)}
      </Group>
      <Group title="Effects" note={fx === 'none' ? 'Nothing is moving now. Choose what does under Looks.' : `Now showing ${fx}. Clicks pass straight through.`}>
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
      <h3 data-line="On your desktop" className="mt-7 mb-1 w-fit text-[0.95rem] font-[450]">On your desktop</h3>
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
      <Group note="Rests at the top of the screen and opens when the pointer reaches it. Drop files on it to keep them on the shelf.">
        {b.toggle('enabled', 'Show the notch')}
        <MonitorPick module="notch" />
        {b.pick('idle', 'With nothing going on', [{ id: 'capsule', name: 'The time' }, { id: 'line', name: 'Thin line' }], 'Over a maximised program it is always a thin line.')}
        {b.toggle('autoHide', 'Invisible at rest', 'Nothing is drawn until you point at it.')}
      </Group>
      <Group title="Contents">
        {b.toggle('showMusic', 'Music')}
        {b.toggle('showFocus', 'Focus session')}
        {b.toggle('showLyrics', 'Lyrics', 'Needs lyrics to be on under Music.')}
        {b.toggle('showDiscord', 'Discord call', 'Needs a connection under Discord.')}
        {b.toggle('showClock', 'Date and time')}
      </Group>
      <Group title="Shape and movement">
        {b.slider('position', 'Position across the screen', 0, 1, 0.01, pct)}
        {b.slider('width', 'Width', 420, 720, 10, px)}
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
        {b.toggle('hideMaximised', 'Hide while a program is maximised', 'Move the pointer to the edge to bring it back.')}
        {b.toggle('autoHide', 'Always hide until the pointer reaches the edge')}
        {b.toggle('showRunning', 'Show running apps that are not pinned')}
        {b.toggle('showClock', 'Show the date, time and volume', 'Click the date for the month and your plans.')}
        {b.toggle('panel', 'Show a bar behind the icons', 'When off, only the icons are shown.')}
        {b.toggle('badges', 'Show how many notifications are waiting', s.notifications.enabled ? 'Counts what Windows passed on, which can differ from the number in the app. Clears when you open the app.' : 'Needs notifications, which are off. Turn them on under Notifications.')}
      </Group>
      <Group title="Folders" note="Drop a folder on the dock to pin it.">
        {b.toggle('stacks', 'Open folders on the dock itself', 'Shows what is inside above the dock. When off, folders open in File Explorer.')}
        {s.dock.stacks && b.pick('stackSort', 'Order', [{ id: 'new', name: 'Newest first' }, { id: 'name', name: 'By name' }])}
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

function Gaming() {
  const s = useSettings();
  const b = bind('gaming', s);
  return (
    <>
      <Group note="Starts when an app fills the whole screen, and ends when it stops. In games AURA never takes clicks or keys.">
        {b.toggle('auto', 'Turn on automatically')}
        {b.pick('notch', 'Notch during games', [{ id: 'hide', name: 'Hidden' }, { id: 'compact', name: 'Small' }], 'Small shows music, calls and timers at the top of the game, and nothing when there are none.')}
        {s.gaming.notch === 'compact' && b.slider('opacity', 'Notch opacity', 0.2, 1, 0.05, pct)}
        {b.pick('notifications', 'Notifications during games', [{ id: 'hide', name: 'Hold back' }, { id: 'priority', name: 'Priority only' }, { id: 'all', name: 'Show' }], 'Held back ones are kept in the list. Shown ones ignore the mouse.')}
        {s.gaming.notch === 'compact' && b.toggle('call', 'Discord call in the notch', 'Shows who is speaking and whether you are muted.')}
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
      <SpeedCheck />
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
        <Line name="Wallpapers, cats and pointers" about="Made for AURA. The scenes are rendered in Blender, and the cats and pointers are drawn pixel by pixel." />
        <Line name="Weather" about="Open-Meteo.com, CC BY 4.0" />
        <Line name="Image tools" about="Background removal by U²-Net (Apache 2.0). Enlarging by Real-ESRGAN (BSD 3-Clause). Both run on this PC." />
        <Line name="Drawing" about="Pen strokes by perfect-freehand (MIT)." />
        <Line name="Typefaces and icons" about="Lexend, Fraunces and Pixelify Sans under the SIL Open Font License. Phosphor Icons under MIT." />
      </Group>
    </>
  );
}

type Page = [id: string, name: string, view: (p: { go: Go }) => ReactNode];
/** The bar along the bottom, and the pages behind each name. */
const places: [string, Page[]][] = [
  ['Home', [['general', 'General', General], ['tools', 'Tools', Tools], ['about', 'About', About]]],
  ['Space', [['desktop', 'Desktop', DesktopPage], ['notch', 'Notch', Notch], ['dock', 'Dock', Dock]]],
  ['Focus', [['focus', 'Focus', FocusPage]]],
  ['Cat', [['companion', 'Cat', CatPage]]],
  ['Widgets', [['widgets', 'Widgets', Widgets]]],
  ['Looks', [['themes', 'Looks', LooksPage], ['wallpapers', 'Wallpapers', Wallpapers], ['materials', 'Glass', Materials], ['appearance', 'Details', Appearance]]],
  ['Connect', [['music', 'Music', Music], ['discord', 'Discord', Discord], ['messages', 'Messages', Messages], ['notifications', 'Notifications', Notifications]]],
  ['Boost', [['performance', 'Performance', Performance], ['gaming', 'Gaming', Gaming], ['system', 'System', System]]],
];
const everyPage = places.flatMap(([place, pages]) => pages.map(([id, name]) => ({ id, name, place })));
const known = (id?: string | null) => places.some(([, pages]) => pages.some((p) => p[0] === id));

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
        {b.toggle('hideTaskbar', 'Hide the Windows taskbar', 'Leaves only the dock at the bottom. The taskbar comes back when AURA closes.')}
        {b.toggle('launchAtStartup', 'Start with Windows')}
      </div>
      <button className="btn primary w-fit !px-6 !py-2.5 text-[0.95rem]" onClick={() => { patch({ general: { onboarded: true } }); void getCurrentWindow().close(); }}>Go to my desktop</button>
    </div>
  );
}

export default function Settings() {
  const s = useSettings();
  const [page, setPage] = useState(known(boot.page) ? boot.page! : 'themes');
  useEvent<string>('settings:page', useCallback((p) => known(p) && setPage(p), []));
  // Each place opens on the page last seen there.
  const last = useRef<Record<string, string>>({});
  /** A line to bring into view, as the search box found it. */
  const [seek, setSeek] = useState<{ line: string; under?: string } | null>(null);
  const go: Go = (to, line, under) => {
    setPage(to);
    setSeek(line ? { line, under } : null);
  };
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!seek) return;
    let tries = 0;
    const find = (name?: string) => name && [...(main.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])].find((e) => e.dataset.line === name);
    // Parts of a page appear once what they show has been read, so look for a moment.
    const t = setInterval(() => {
      const e = find(seek.line) || (++tries > 12 && find(seek.under));
      if (!e && tries < 25) return;
      clearInterval(t);
      if (!e) return;
      e.scrollIntoView({ block: 'center' });
      e.classList.remove('found');
      void e.offsetWidth;
      e.classList.add('found');
    }, 50);
    return () => clearInterval(t);
  }, [seek]);
  const [place, pages] = places.find(([, l]) => l.some((p) => p[0] === page))!;
  last.current[place] = page;
  const [, name, View] = pages.find((p) => p[0] === page)!;
  // These two lay out their own heading.
  const bare = page === 'companion' || page === 'themes';
  return (
    <Frame bar={s.general.onboarded && <Find pages={everyPage} go={go} />}>
      {!s.general.onboarded ? (
        <div className="size-full overflow-auto"><Welcome /></div>
      ) : (
        <div className="relative h-full">
          <main key={page} ref={main} className="h-full overflow-x-hidden overflow-y-auto px-10 pt-5 pb-24">
            <div className={`mx-auto animate-[fade_.25s] ${bare || place === 'Looks' ? 'max-w-5xl' : 'max-w-3xl'}`}>
              {!bare && (
                <header className="mb-5 flex min-h-8 items-center gap-1 pr-[calc(7.5rem+min(20rem,34vw))]">
                  {pages.length > 1 ? <div role="tablist" aria-label={place} className="-ml-2.5 flex flex-wrap items-baseline">{pages.map((p) => <button key={p[0]} role="tab" aria-selected={p[0] === page} onClick={() => setPage(p[0])} className={`px-2.5 transition-colors ${p[0] === page ? 'text-[1.5rem] font-[420]' : 'text-[1.02rem] text-dim hover:text-ink'}`}>{p[1]}</button>)}</div> : <h1 className="text-[1.5rem] font-[420]">{name}</h1>}
                </header>
              )}
              <View go={go} />
            </div>
          </main>
          <nav aria-label="Settings" className="absolute bottom-5 left-1/2 flex -translate-x-1/2 gap-0.5 rounded-full bg-tint p-1.5 shadow-xl ring-1 shadow-black/40 ring-line">
            {places.map(([n, l]) => <button key={n} aria-current={n === place ? 'page' : undefined} onClick={() => setPage(last.current[n] ?? l[0][0])} className={`rounded-full px-4.5 py-2 transition-colors ${n === place ? 'bg-ink font-[450] text-tint' : 'text-dim hover:bg-fill hover:text-ink'}`}>{n}</button>)}
          </nav>
        </div>
      )}
    </Frame>
  );
}
