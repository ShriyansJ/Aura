import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { ArrowLeft, Broom, CaretRight, FolderOpen, HardDrive, Trash, Usb } from '@phosphor-icons/react';
import { call, report, run } from '../lib/bridge';
import { useEvent } from '../lib/store';
import { bytes } from '../lib/time';
import { treemap } from '../lib/treemap';
import { useLook } from '../theme/useLook';
import { Segmented } from '../ui/controls';
import { Frame } from '../ui/Frame';

export interface Drive {
  path: string;
  name: string;
  kind: 'disk' | 'removable' | 'network' | 'optical';
  format: string;
  total: number;
  free: number;
  system: boolean;
}
interface Progress {
  files: number;
  size: number;
  done: number | null;
  closed: number;
}
interface Child {
  id: number;
  name: string;
  size: number;
  files: number;
  more: boolean;
}
interface Folder {
  id: number;
  path: string;
  trail: [number, string][];
  size: number;
  files: number;
  loose: number;
  children: Child[];
}
interface Overview {
  big: { path: string; size: number; modified: number }[];
  kinds: Record<string, number>;
}
interface Leftovers {
  places: { id: string; size: number; files: number; kept: number }[];
  bin: number;
  bin_files: number;
}

// Each kind keeps its colour whatever its size. Checked for colour-blind separation on light and dark glass.
const KINDS: [id: string, name: string, dark: string, light: string][] = [
  ['apps', 'Programs', '#338ced', '#257de0'],
  ['videos', 'Videos', '#e76624', '#f47230'],
  ['pictures', 'Pictures', '#00a888', '#00b894'],
  ['music', 'Music', '#d28e05', '#f2a600'],
  ['documents', 'Documents', '#e24d8b', '#ee7fac'],
  ['archives', 'Archives', '#0aac23', '#008a17'],
  ['other', 'Other', 'rgb(var(--text) / .32)', 'rgb(var(--text) / .32)'],
];
const date = (t: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(t);
export const driveName = (d: Drive) => `${d.name || (d.kind === 'removable' ? 'Removable drive' : d.kind === 'network' ? 'Network drive' : 'Local drive')} (${d.path[0]}:)`;
const count = (n: number, one = 'file') => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const share = (a: number, b: number) => (b ? (a / b < 0.01 ? 'under 1%' : `${Math.round((a / b) * 100)}%`) : '');

export function useDrives(active = true) {
  const [list, set] = useState<Drive[] | null>(null);
  const read = useCallback(() => void call<Drive[]>('storage_drives').then(set, report), []);
  useEffect(() => {
    if (!active) return;
    read();
    const t = setInterval(read, 60_000);
    return () => clearInterval(t);
  }, [active, read]);
  return [list, read] as const;
}

function Kinds({ kinds }: { kinds: Record<string, number> }) {
  const dark = !useLook().light;
  const total = Object.values(kinds).reduce((a, b) => a + b, 0) || 1;
  const list = KINDS.map(([id, name, d, l]) => ({ id, name, color: dark ? d : l, n: kinds[id] ?? 0 })).filter((k) => k.n / total > 0.002);
  return (
    <div>
      <div className="flex h-3 gap-0.5" role="img" aria-label={list.map((k) => `${k.name} ${bytes(k.n)}`).join(', ')}>
        {list.map((k) => <i key={k.id} title={`${k.name}, ${bytes(k.n)}, ${share(k.n, total)}`} className="block min-w-1 first:rounded-l last:rounded-r hover:opacity-80" style={{ flex: k.n / total, background: k.color }} />)}
      </div>
      <ul className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.78rem]">
        {list.map((k) => <li key={k.id} className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm" style={{ background: k.color }} />{k.name}<span className="text-dim">{bytes(k.n)}</span></li>)}
      </ul>
    </div>
  );
}

function Map({ f, go }: { f: Folder; go: (id: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState([0, 0]);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height]));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  const cells = useMemo(() => {
    const kids: (Child & { loose?: boolean })[] = [...f.children];
    const rest = f.size - f.loose - f.children.reduce((a, c) => a + c.size, 0);
    if (f.loose) kids.push({ id: -1, name: 'Files in this folder', size: f.loose, files: 0, more: false, loose: true });
    if (rest > 0) kids.push({ id: -2, name: 'Smaller folders', size: rest, files: 0, more: false, loose: true });
    return treemap(kids, size[0], size[1]).filter((c) => c.w > 3 && c.h > 3);
  }, [f, size]);
  const most = cells[0]?.item.size ?? 1;
  return (
    <div ref={box} className="relative h-full min-h-0 overflow-hidden rounded-xl">
      {cells.map(({ item, x, y, w, h }) => {
        const deep = 0.16 + 0.5 * Math.sqrt(item.size / most);
        const big = w > 74 && h > 40;
        return (
          <button
            key={item.id}
            title={`${item.name}\n${bytes(item.size)}, ${share(item.size, f.size)}${item.files ? `\n${count(item.files)}` : ''}`}
            aria-label={`${item.name}, ${bytes(item.size)}`}
            disabled={item.loose}
            onClick={() => go(item.id)}
            className={`absolute overflow-hidden text-left transition-[filter] ${item.loose ? '' : 'hover:brightness-125'}`}
            style={{ left: x, top: y, width: w, height: h, padding: 1 }}
          >
            <span className="block size-full overflow-hidden rounded-[5px] p-2" style={{ background: item.loose ? 'rgb(var(--text) / .1)' : `rgb(var(--accent) / ${deep.toFixed(3)})` }}>
              {big && <><span className="line-clamp-2 leading-tight font-[450] [overflow-wrap:anywhere]">{item.name}</span><span className="num mt-0.5 block text-[0.74rem] text-ink/80">{bytes(item.size)}</span></>}
            </span>
          </button>
        );
      })}
      {!cells.length && <p className="grid h-full place-content-center text-dim">This folder is empty.</p>}
    </div>
  );
}

const PLACES: Record<string, [name: string, about: string]> = {
  temp: ['Temporary files', 'Left behind by programs and installers in your temporary folder.'],
  crash: ['Crash reports', 'Saved by Windows when programs stopped working.'],
  shaders: ['Shader cache', 'Games and browsers make it again, so the first launch after may be slower.'],
};
function Clean({ done }: { done: () => void }) {
  const [l, set] = useState<Leftovers | null>(null);
  const [on, setOn] = useState<Record<string, boolean>>({ temp: true, crash: true });
  const [busy, setBusy] = useState(false);
  const [told, tell] = useState('');
  const look = useCallback(() => call<Leftovers>('cleanup_look').then(set, report), []);
  useEffect(() => void look(), [look]);
  if (!l) return <p className="text-dim">Looking for leftovers</p>;
  const picked = l.places.filter((p) => on[p.id] && p.files);
  const sum = picked.reduce((a, p) => a + p.size, 0);
  const go = () => {
    setBusy(true);
    void call<{ size: number; files: number; kept: number }>('cleanup_run', { ids: picked.map((p) => p.id) })
      .then((r) => tell(`Freed ${bytes(r.size)} from ${count(r.files)}.${r.kept ? ` ${r.kept.toLocaleString()} were in use and stayed.` : ''}`), report)
      .then(look)
      .finally(() => (setBusy(false), done()));
  };
  return (
    <div className="max-w-2xl">
      <p className="mb-3 max-w-[62ch] text-dim">Only files untouched for a week are deleted, and only from these places. Your own folders are never cleaned.</p>
      <ul className="divide-y divide-line">
        {l.places.map((p) => (
          <li key={p.id}>
            <label className="flex items-center gap-3 py-2.5">
              <input type="checkbox" className="size-4 accent-[rgb(var(--accent))]" checked={!!on[p.id] && p.files > 0} disabled={!p.files} onChange={(e) => setOn({ ...on, [p.id]: e.target.checked })} />
              <span className="min-w-0 flex-1"><span className="block">{PLACES[p.id]?.[0] ?? p.id}</span><span className="block text-[0.76rem] text-dim">{PLACES[p.id]?.[1]}</span></span>
              <span className="num flex-none text-dim">{p.files ? `${bytes(p.size)}, ${count(p.files)}` : 'Nothing old'}</span>
            </label>
          </li>
        ))}
        <li className="flex items-center gap-3 py-2.5">
          <Trash size={16} className="text-dim" />
          <span className="min-w-0 flex-1"><span className="block">Recycle Bin</span><span className="block text-[0.76rem] text-dim">These are your own files, so look through it and empty it yourself.</span></span>
          <span className="num flex-none text-dim">{l.bin_files ? `${bytes(l.bin)}, ${count(l.bin_files, 'item')}` : 'Empty'}</span>
          <button className="btn" onClick={() => run('windows_page', { page: 'bin' })}>Open</button>
        </li>
      </ul>
      <div className="mt-4 flex items-center gap-4">
        <button className="btn primary" disabled={!sum || busy} onClick={go}>{busy ? 'Deleting' : sum ? `Delete ${bytes(sum)}` : 'Nothing to delete'}</button>
        <span role="status" className="text-dim">{told}</span>
      </div>
    </div>
  );
}

export default function Storage() {
  const [drives, again] = useDrives();
  const [view, setView] = useState<'drives' | 'folders' | 'files' | 'clean'>('drives');
  const [root, setRoot] = useState<string | null>(null);
  const [p, setP] = useState<Progress | null>(null);
  const [f, setF] = useState<Folder | null>(null);
  const [o, setO] = useState<Overview | null>(null);
  const go = useCallback((id: number) => void call<Folder>('storage_folder', { id }).then(setF, report), []);
  useEvent<Progress>('storage:scan', useCallback((n) => {
    setP(n);
    if (n.done === null) return;
    go(0);
    void call<Overview>('storage_overview').then(setO, report);
  }, [go]));
  const scan = (path: string) => {
    setRoot(path);
    setF(null);
    setO(null);
    setP({ files: 0, size: 0, done: null, closed: 0 });
    setView('folders');
    void call('storage_scan', { root: path }).catch((e) => (report(e), setView('drives')));
  };
  const drive = drives?.find((d) => d.path === root);
  const working = p && p.done === null;
  const inside = view === 'folders' || view === 'files';
  const forget = useCallback(() => call('storage_forget'), []);

  return (
    <Frame title="Storage" beforeClose={forget}>
      <div className="flex h-full flex-col px-6 pb-6">
        <div className="mb-4 flex h-9 flex-none items-center gap-3">
          {view !== 'drives' && <button className="btn" onClick={() => (void forget(), setView('drives'), setRoot(null))}><ArrowLeft size={14} /> Drives</button>}
          {inside && f && <Segmented label="Show" value={view} options={[{ id: 'folders', name: 'Folders' }, { id: 'files', name: 'Largest files' }]} onChange={(v) => setView(v as 'folders' | 'files')} />}
          {inside && f && p?.done != null && <span className="num ml-auto truncate text-dim">{f.trail[0][1]}: {bytes(p.size)} in {count(p.files)}</span>}
        </div>

        {view === 'drives' && (
          <div className="min-h-0 flex-1 overflow-auto">
            <ul className="divide-y divide-line">
              {drives?.map((d) => {
                const used = d.total - d.free;
                const tight = d.free / d.total < 0.1;
                return (
                  <li key={d.path} className="flex items-center gap-5 py-4">
                    {d.kind === 'removable' ? <Usb size={34} weight="duotone" className="flex-none text-accent" /> : <HardDrive size={34} weight="duotone" className="flex-none text-accent" />}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-4"><h2 className="truncate text-[0.98rem]">{driveName(d)}{d.system && <span className="ml-2 text-[0.76rem] text-dim">Windows is here</span>}</h2><span className="num flex-none">{bytes(d.free)} free <span className="text-dim">of {bytes(d.total)}</span></span></div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-fill2" role="img" aria-label={`${Math.round((used / d.total) * 100)}% used`}><div className="h-full rounded-full bg-accent" style={{ width: `${(used / d.total) * 100}%` }} /></div>
                      <div className="num mt-1.5 text-[0.76rem] text-dim">{bytes(used)} used, {d.format}{tight && ', nearly full'}</div>
                    </div>
                    <button className="btn primary" aria-label={`See what fills ${driveName(d)}`} onClick={() => scan(d.path)}>See what fills it</button>
                  </li>
                );
              })}
            </ul>
            <div className="flex gap-2 pt-5">
              <button className="btn" onClick={() => setView('clean')}><Broom size={16} /> Clean up leftovers</button>
              <button className="btn" onClick={() => void open({ directory: true }).then((d) => d && scan(d)).catch(report)}><FolderOpen size={16} /> Look at a folder</button>
            </div>
          </div>
        )}

        {view === 'clean' && <div className="min-h-0 flex-1 overflow-auto"><Clean done={again} /></div>}

        {inside && working && (
          <div className="grid flex-1 content-center justify-items-center gap-2 pb-16 text-center">
            <div className="display num text-[2rem] font-[300]">{bytes(p.size)}</div>
            <p className="num text-dim">{p.files.toLocaleString()} files so far in {root}</p>
            <div className="my-3 h-1.5 w-72 overflow-hidden rounded-full bg-fill2"><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: drive ? `${Math.min(99, (p.size / (drive.total - drive.free)) * 100)}%` : '30%' }} /></div>
            <button className="btn" onClick={() => (void forget(), setView('drives'), setRoot(null))}>Stop</button>
          </div>
        )}

        {view === 'folders' && f && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex flex-none items-center gap-1">
              <nav aria-label="Folder" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
                {f.trail.map(([id, name], i) => (
                  <span key={id} className="flex min-w-0 items-center gap-0.5">{i > 0 && <CaretRight size={11} className="flex-none text-dim" />}<button className={`truncate rounded-md px-1.5 py-0.5 hover:bg-fill ${i === f.trail.length - 1 ? '' : 'text-dim'}`} onClick={() => go(id)}>{name}</button></span>
                ))}
                <span className="num ml-2 flex-none text-dim">{bytes(f.size)}</span>
              </nav>
              <button className="btn" onClick={() => run('storage_reveal', { id: f.id })}><FolderOpen size={15} /> Show in File Explorer</button>
            </div>
            <div className="min-h-0 flex-1"><Map f={f} go={go} /></div>
            {f.id === 0 && o && <div className="flex-none"><Kinds kinds={o.kinds} /></div>}
            {f.id === 0 && !!p?.closed && <p className="flex-none text-[0.76rem] text-dim">{count(p.closed, 'folder')} {p.closed === 1 ? 'belongs' : 'belong'} to Windows or another account and could not be opened.</p>}
          </div>
        )}

        {view === 'files' && o && (
          <ul className="min-h-0 flex-1 overflow-auto">
            {!o.big.length && <li className="pt-10 text-center text-dim">No file here is larger than 1 MB.</li>}
            {o.big.map((b) => {
              const i = b.path.lastIndexOf('\\');
              return (
                <li key={b.path} className="group flex items-center gap-4 rounded-lg px-2 py-1.5 hover:bg-fill">
                  <span className="num w-18 flex-none text-right">{bytes(b.size)}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate">{b.path.slice(i + 1)}</span><span className="block truncate text-[0.74rem] text-dim">{b.path.slice(0, i)}</span></span>
                  <span className="num flex-none text-[0.76rem] text-dim">{b.modified > 0 && date(b.modified)}</span>
                  <button className="icon-btn sm" aria-label={`Show ${b.path.slice(i + 1)} in File Explorer`} title="Show in File Explorer" onClick={() => run('storage_reveal', { path: b.path })}><FolderOpen size={16} /></button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Frame>
  );
}
