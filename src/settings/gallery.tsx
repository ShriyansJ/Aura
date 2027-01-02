import { useCallback, useEffect, useState } from 'react';
import { DownloadSimple, FilmStrip, Heart, MagnifyingGlass, Trash } from '@phosphor-icons/react';
import { open } from '@tauri-apps/plugin-dialog';
import { call, fileUrl, report, run } from '../lib/bridge';
import { monitors, patch, useSettings } from '../lib/store';
import { Glass } from '../theme/Glass';
import { cssVars, materials, resolve, themes, type MaterialKind } from '../theme/theme';
import { usePaper } from '../theme/useLook';
import { Segmented } from '../ui/controls';
import { bind, Group, Line, pct, px } from './parts';

const thumbs = new Map<string, Promise<string>>();
export function Thumb({ id, cmd = 'wallpaper_thumb', arg = 'id', className = '' }: { id: string; cmd?: string; arg?: string; className?: string }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    if (!thumbs.has(id)) thumbs.set(id, call<string>(cmd, { [arg]: id }).then(fileUrl));
    thumbs.get(id)!.then((u) => live && set(u), () => thumbs.delete(id));
    return () => void (live = false);
  }, [id]);
  return <div className={`bg-fill2 bg-cover bg-center ${className}`} style={{ backgroundImage: src && `url("${src}")` }} />;
}

export interface Entry {
  id: string;
  title: string;
  tags: string[];
  favourite: boolean;
  imported: boolean;
  video: boolean;
}
interface External {
  engine: 'wallpaper-engine' | 'lively';
  title: string;
  file: string;
  preview: string | null;
  kind: string;
}
/** The wallpaper library, and the one on show. `target` is a display's key, or every display. */
export function useLibrary(target = 'every') {
  const s = useSettings();
  const [list, setList] = useState<Entry[]>([]);
  const load = useCallback(() => void call<Entry[]>('wallpaper_library').then(setList, report), []);
  useEffect(load, [load]);
  const base = s.wallpaper;
  const cfg = target === 'every' ? base : { ...base, ...s.monitors[target]?.wallpaper };
  const set = (c: Record<string, unknown>) => {
    if (target === 'every') {
      // Applies everywhere, so single-display choices must not keep winning.
      const clear = Object.fromEntries(Object.entries(s.monitors).filter(([, v]: any) => v.wallpaper).map(([k]) => [k, { wallpaper: null }]));
      patch({ wallpaper: { engine: 'aura', ...c }, monitors: clear });
    } else patch({ wallpaper: { engine: 'aura' }, monitors: { [target]: { wallpaper: { ...s.monitors[target]?.wallpaper, ...c } } } });
  };
  const current: string | null | undefined = base.engine === 'aura' ? (cfg.id ?? themes.find((t) => t.id === s.theme)?.wallpaper) : null;
  const [adding, setAdding] = useState(false);
  const add = async () => {
    const [images, videos] = [['jpg', 'jpeg', 'png', 'webp', 'bmp'], ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'wmv']];
    const sel = await open({ multiple: true, filters: [{ name: 'Pictures and videos', extensions: [...images, ...videos] }] });
    if (!sel) return;
    setAdding(true);
    const ids = await call<string[]>('wallpaper_import', { paths: sel }).finally(() => { setAdding(false); load(); });
    if (ids[0]) set({ id: ids[0] });
  };
  const remove = (w: Entry) => void call('wallpaper_remove', { id: w.id }).then(() => { if (current === w.id) set({ id: null }); load(); }, report);
  const like = (w: Entry) => {
    setList(list.map((x) => (x.id === w.id ? { ...x, favourite: !x.favourite } : x)));
    run('wallpaper_favourite', { id: w.id, on: !w.favourite });
  };
  return { list, cfg, set, current, add, adding, remove, like };
}

export function WallpaperTile({ w, lib }: { w: Entry; lib: ReturnType<typeof useLibrary> }) {
  const on = lib.current === w.id;
  return (
    <div className="group relative">
      <button aria-pressed={on} aria-label={w.title} onClick={() => lib.set({ id: w.id })} className={`block aspect-video w-full overflow-hidden rounded-2xl ${on ? 'outline-2 outline-offset-2 outline-white' : ''}`}>
        <Thumb id={w.id} className="size-full transition-transform duration-700 ease-out group-hover:scale-105" />
      </button>
      {w.video && <span className="pointer-events-none absolute top-2 left-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[0.7rem] text-white"><FilmStrip size={13} /> Video</span>}
      <div className="mt-1 flex h-7 items-center justify-between pl-1">
        <span className="truncate">{w.title}</span>
        <span className="flex">
          {w.imported && <button className="icon-btn sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Remove ${w.title}`} onClick={() => lib.remove(w)}><Trash size={15} /></button>}
          <button className="icon-btn sm" aria-pressed={w.favourite} aria-label={`Favourite ${w.title}`} onClick={() => lib.like(w)}><Heart size={16} weight={w.favourite ? 'fill' : 'regular'} className={w.favourite ? 'text-accent' : ''} /></button>
        </span>
      </div>
    </div>
  );
}

export function Wallpapers() {
  const s = useSettings();
  const all = monitors.use();
  const [target, setTarget] = useState('every');
  const lib = useLibrary(target);
  const { list, cfg, set, current } = lib;
  const base = s.wallpaper;
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('all');
  const [ext, setExt] = useState<External[] | null>(null);
  const [has, setHas] = useState<{ wallpaperEngine: boolean; lively: boolean } | null>(null);
  // Read again on return, since it may have been installed or given new wallpapers meanwhile.
  useEffect(() => {
    const read = () => {
      call<External[]>('external_list').then(setExt, report);
      call<{ wallpaperEngine: boolean; lively: boolean }>('external_engines').then(setHas, report);
    };
    read();
    addEventListener('focus', read);
    return () => removeEventListener('focus', read);
  }, []);
  const we = base.engine === 'wallpaper-engine';

  const tags = ['all', 'favourites', ...new Set(list.flatMap((w) => w.tags))];
  const seen = list.filter((w) => (tag === 'all' || (tag === 'favourites' ? w.favourite : w.tags.includes(tag))) && `${w.title} ${w.tags.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()));
  const live = ext && ext.length > 0 && (
      <Group title="Live wallpapers on this PC" note="From Wallpaper Engine and Lively. They keep drawing the desktop, and AURA's widgets sit on top.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 pt-3">
          {ext.map((e) => (
            <button key={e.file} onClick={() => run('external_apply', { file: e.file })} className="text-left">
              {e.preview ? <Thumb id={e.file} cmd="external_thumb" arg="file" className={`aspect-video rounded-lg ${base.external?.file === e.file && base.engine === e.engine ? 'shadow-[0_0_0_2px_rgb(var(--accent))]' : ''}`} /> : <div className="aspect-video rounded-lg bg-fill2" />}
              <div className="mt-1 truncate text-[0.78rem]">{e.title}</div>
            </button>
          ))}
        </div>
      </Group>
    );
  return (
    <>
      <Group>
        {all.length > 1 && <Line name="Change wallpaper on"><Segmented label="Display" value={target} options={[{ id: 'every', name: 'Every display' }, ...all.map((m) => ({ id: m.key, name: m.name }))]} onChange={setTarget} /></Line>}
        <Line name="Drawn by" about={we ? (has?.wallpaperEngine === false ? 'Wallpaper Engine is not installed any more, so your Windows wallpaper shows.' : `${base.external?.title ? `${base.external.title} is showing. ` : ''}AURA follows whatever you choose in Wallpaper Engine.`) : base.engine === 'windows' ? 'AURA leaves your Windows wallpaper alone and matches its glass to it.' : base.engine === 'aura' ? undefined : `${base.external?.title ?? 'An external engine'} is showing. The glass samples its preview image.`}>
          <Segmented label="Engine" value={base.engine} options={[{ id: 'aura', name: 'AURA' }, { id: 'windows', name: 'Windows' }, ...(has?.wallpaperEngine || we ? [{ id: 'wallpaper-engine', name: 'Wallpaper Engine' }] : []), ...(base.engine === 'lively' ? [{ id: 'lively', name: 'Lively' }] : [])]} onChange={(engine) => patch({ wallpaper: { engine } })} />
        </Line>
        {has && (has.wallpaperEngine
          ? <Line name="Wallpaper Engine" about="Get more wallpapers and change how they look there."><button className="btn" onClick={() => run('live_wallpaper_open')}>Open it</button></Line>
          : <Line name="Wallpaper Engine" about="Moving wallpapers from the Steam Workshop. Once it is installed, AURA can follow it."><button className="btn" onClick={() => run('live_wallpaper_open')}>Install from Steam</button></Line>)}
        {base.engine === 'aura' && <Line name="Fit" about={{ fill: 'Covers the screen from the centre.', fit: 'Shows the whole picture over a blurred copy.', crop: 'Covers the screen from a point you choose.' }[cfg.fit as string]}>
          <Segmented label="Fit" value={cfg.fit} options={[{ id: 'fill', name: 'Fill' }, { id: 'fit', name: 'Fit' }, { id: 'crop', name: 'Crop' }]} onChange={(fit) => set({ fit })} />
        </Line>}
        {base.engine === 'aura' && cfg.fit === 'crop' && current && <Crop id={current} cfg={cfg} set={set} />}
      </Group>
      {we && live}
      <div data-line="Import" className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative w-56"><MagnifyingGlass className="absolute top-2.25 left-2.5 text-dim" /><input className="field !pl-8" aria-label="Search wallpapers" placeholder="Search wallpapers" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="btn" disabled={lib.adding} onClick={() => void lib.add().catch(report)}><DownloadSimple /> {lib.adding ? 'Adding' : 'Import'}</button>
        <span className="text-[0.76rem] text-dim">Pictures, or videos up to 1 GB. Videos play without sound and pause while a window covers them.</span>
      </div>
      <div className="mb-4 flex flex-wrap gap-1">{tags.map((t) => <button key={t} aria-pressed={tag === t} onClick={() => setTag(t)} className={`rounded-full px-2.5 py-0.5 text-[0.78rem] capitalize ${tag === t ? 'bg-ink text-tint' : 'text-dim hover:bg-fill'}`}>{t}</button>)}</div>
      {!seen.length && list.length > 0 && <p className="py-8 text-center text-dim">{tag === 'favourites' ? 'No favourites yet. Use the heart on any wallpaper.' : 'Nothing matches that search.'}</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-4">
        {seen.map((w) => <WallpaperTile key={w.id} w={w} lib={lib} />)}
      </div>
      {!we && live}
    </>
  );
}

function Crop({ id, cfg, set }: { id: string; cfg: any; set: (c: Record<string, unknown>) => void }) {
  const [at, setAt] = useState({ x: cfg.focusX, y: cfg.focusY, z: cfg.zoom });
  const from = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const c = (v: number) => Math.max(0, Math.min(1, v));
    return { ...at, x: c((e.clientX - r.left) / r.width), y: c((e.clientY - r.top) / r.height) };
  };
  const save = (v = at) => set({ focusX: v.x, focusY: v.y, zoom: v.z });
  return (
    <div className="flex items-center gap-5 py-3">
      <div className="relative w-64 flex-none touch-none overflow-hidden rounded-lg" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setAt(from(e)); }} onPointerMove={(e) => e.buttons && setAt(from(e))} onPointerUp={(e) => save(from(e))}>
        <Thumb id={id} className="aspect-video" />
        <i className="pointer-events-none absolute size-5 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/.5)]" style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }} />
      </div>
      <div className="flex-1"><p className="mb-2 text-dim">Drag the marker to the part to keep in view.</p>
        <label className="flex items-center gap-3">Zoom<input type="range" min={1} max={3} step={0.05} value={at.z} style={{ '--p': `${((at.z - 1) / 2) * 100}%` } as any} onChange={(e) => setAt({ ...at, z: Number(e.target.value) })} onPointerUp={() => save()} onKeyUp={() => save()} /></label>
      </div>
    </div>
  );
}

export function Materials() {
  const s = useSettings();
  const paper = usePaper();
  const look = resolve(s, paper);
  const b = bind('material', s);
  const g = look.material;
  const changed = Object.entries(s.material).some(([k, v]) => k !== 'kind' && v !== null);
  return (
    <>
      <div className="mb-6 grid grid-cols-3 gap-3">
        {(Object.keys(materials) as MaterialKind[]).map((k) => {
          const l = resolve({ ...s, material: { ...s.material, kind: k, opacity: null, blur: null, saturation: null, brightness: null, border: null, shadow: null } }, paper);
          return (
            <button key={k} aria-pressed={look.kind === k} data-material={k} onClick={() => patch({ material: { kind: k, opacity: null, blur: null, saturation: null, brightness: null, border: null, shadow: null } })} style={cssVars(l) as any} className={`relative grid h-27 place-items-center overflow-hidden rounded-xl text-ink ${look.kind === k ? 'shadow-[0_0_0_2.5px_rgb(var(--accent))]' : 'hover:shadow-[0_0_0_2px_rgb(var(--text)/.5)]'}`}>
              <div className="absolute inset-0"><Thumb id={look.theme.wallpaper} className="size-full" /></div>
              <Glass at={{ left: 260, top: 330 }} w={170} h={70} className="grid h-17 w-[80%] content-center !rounded-xl px-3 text-left"><b className="font-[450]">{materials[k].name}</b><span className="text-[0.7rem] text-dim">{materials[k].about}</span></Glass>
            </button>
          );
        })}
      </div>
      <Group title="Fine tuning" note="Applies to every panel straight away.">
        {b.slider('opacity', 'Opacity', 0, 1, 0.01, pct, g.opacity)}
        {b.slider('blur', 'Blur', 0, 60, 1, px, g.blur)}
        {b.slider('saturation', 'Saturation', 0, 2.5, 0.05, pct, g.saturation)}
        {b.slider('brightness', 'Brightness', 0.3, 1.6, 0.02, pct, g.brightness)}
        {b.slider('border', 'Rim', 0, 1, 0.02, pct, g.border)}
        {b.slider('shadow', 'Shadow', 0, 1, 0.02, pct, g.shadow)}
      </Group>
      <button className="btn" disabled={!changed} onClick={() => patch({ material: { opacity: null, blur: null, saturation: null, brightness: null, border: null, shadow: null } })}>Back to this material's defaults</button>
    </>
  );
}
