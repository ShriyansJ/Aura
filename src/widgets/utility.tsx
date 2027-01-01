import { useCallback, useEffect, useState } from 'react';
import { ArrowsOutSimple, BookOpen, Check, File, Folder, HardDrive, Plus, Stack, SpeakerHigh, X } from '@phosphor-icons/react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { driveName, useDrives } from '../apps/Storage';
import { site } from '../lib/site';
import { call, fileUrl, report, run } from '../lib/bridge';
import { useRecords } from '../lib/store';
import { bytes } from '../lib/time';
import { Programs, speakerIcon, useMixer, Volume } from '../ui/mixer';
import { Empty, Head } from './parts';
import type { WidgetProps } from './registry';

export function VolumeWidget({ visible }: WidgetProps) {
  const { m, set } = useMixer(visible);
  const now = m?.outputs.find((d) => d.current)?.name;
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={SpeakerHigh} title="Volume"><button className="icon-btn sm" aria-label="Open quick settings" onClick={() => run('tool_open', { id: 'quick' })}><ArrowsOutSimple size={15} /></button></Head>
      {m && !m.speakers ? <Empty>No speakers are connected.</Empty> : null}
      {m?.speakers && (
        <div className="-mr-2 min-h-0 flex-1 overflow-auto pr-2">
          <div className="truncate pt-1 text-dim">{now}</div>
          <Volume label="Speakers" level={m.speakers} set={(p) => set('speakers', p)} icon={speakerIcon(m.speakers)} />
          <div className="pt-3"><Programs m={m} set={set} /></div>
        </div>
      )}
    </div>
  );
}

export function StorageWidget({ visible }: WidgetProps) {
  const [drives] = useDrives(visible);
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={HardDrive} title="Storage"><button className="icon-btn sm" aria-label="Open storage" onClick={() => run('tool_open', { id: 'storage' })}><ArrowsOutSimple size={15} /></button></Head>
      <ul className="min-h-0 flex-1 space-y-2.5 overflow-auto pt-1.5">
        {drives?.map((d) => (
          <li key={d.path}>
            <div className="num flex justify-between gap-3 text-[0.78rem]"><span className="truncate">{driveName(d)}</span><span className="flex-none text-dim">{bytes(d.free)} free</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fill2"><div className="h-full rounded-full bg-accent" style={{ width: `${(1 - d.free / d.total) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface ShelfItem {
  id: string;
  name: string;
  folder: string;
  dir: boolean;
  size: number;
  missing: boolean;
}
export function Cover({ it }: { it: ShelfItem }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    if (it.missing) return;
    let live = true;
    void call<string>('shelf_picture', { kind: 'shelf', id: it.id }).then((p) => live && set(fileUrl(p)), () => {});
    return () => void (live = false);
  }, [it.id, it.missing]);
  if (src) return <img src={src} alt="" draggable={false} className="size-11 rounded object-contain" />;
  return it.dir ? <Folder size={34} weight="duotone" /> : <File size={34} weight="duotone" />;
}
/** Files kept at hand: drop them here, drag them out again. Only their places are remembered. */
export function Shelf({ visible }: WidgetProps) {
  const { rows, remove } = useRecords<{ path: string }>('shelf');
  const [list, setList] = useState<ShelfItem[] | null>(null);
  const [over, setOver] = useState(false);
  const box = useCallback((e: HTMLDivElement | null) => {
    if (!e) return;
    const inside = (p: { x: number; y: number }) => {
      const r = e.getBoundingClientRect();
      const [x, y] = [p.x / devicePixelRatio, p.y / devicePixelRatio];
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const off = getCurrentWebview().onDragDropEvent(({ payload: d }) => {
      if (d.type === 'leave') return setOver(false);
      const here = inside(d.position);
      setOver(here && d.type !== 'drop');
      if (d.type === 'drop' && here) run('shelf_add', { paths: d.paths });
    });
    return () => void off.then((f) => f());
  }, []);
  // Files can vanish on their own, so look again when the desktop comes back into view.
  useEffect(() => {
    if (visible) void call<ShelfItem[]>('shelf_list').then(setList, report);
  }, [rows, visible]);
  const add = () => void open({ multiple: true }).then((p) => p && run('shelf_add', { paths: p })).catch(report);
  return (
    <div ref={box} className={`flex h-full flex-col rounded-[inherit] px-4 py-3 transition-shadow ${over ? 'shadow-[inset_0_0_0_2px_rgb(var(--accent))]' : ''}`}>
      <Head icon={Stack} title="Shelf">
        {!!list?.some((i) => i.missing) && <button className="rounded-full px-2 hover:bg-fill" onClick={() => list.filter((i) => i.missing).forEach((i) => remove(i.id))}>Clear missing</button>}
        <button className="icon-btn sm" aria-label="Add files" onClick={add}><Plus size={16} /></button>
      </Head>
      {list && !list.length ? (
        <Empty>Drop files here to keep them at hand.</Empty>
      ) : (
        <ul className="-mx-1.5 grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(74px,1fr))] gap-1 overflow-auto pt-1">
          {list?.map((i) => (
            <li key={i.id} className="group relative">
              <button
                draggable={!i.missing}
                onDragStart={(e) => {
                  // Windows carries the real file; the browser's own drag only carries a picture of it.
                  e.preventDefault();
                  run('shelf_drag', { ids: [i.id] });
                }}
                onDoubleClick={() => run('shelf_do', { kind: 'shelf', id: i.id, action: 'open' })}
                onKeyDown={(e) => e.key === 'Enter' && run('shelf_do', { kind: 'shelf', id: i.id, action: 'open' })}
                title={i.missing ? `${i.name} has been moved or deleted` : `${i.name}\n${i.folder}${i.dir ? '' : `\n${bytes(i.size)}`}\nDouble-click to open, or drag it out`}
                className={`flex w-full flex-col items-center gap-1 rounded-xl px-1 pt-2 pb-1.5 text-accent hover:bg-fill ${i.missing ? 'opacity-45' : ''}`}
              >
                <span className="grid size-11 place-items-center"><Cover it={i} /></span>
                <span className="line-clamp-2 w-full text-center text-[0.72rem] leading-tight text-ink [overflow-wrap:anywhere]">{i.name}</span>
              </button>
              <button className="absolute top-0.5 right-0.5 rounded-full bg-tint p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Take ${i.name} off the shelf`} title="Take off the shelf. The file stays where it is." onClick={() => remove(i.id)}><X size={10} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface Link {
  url: string;
  title: string;
  read: boolean;
  at: number;
}
export function Reading(_: WidgetProps) {
  const { rows, put, remove } = useRecords<Link>('link');
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  if (!rows) return null;
  const add = (t: string) => {
    const host = site(t);
    if (!host) return setBad(true);
    const url = /^https?:\/\//i.test(t.trim()) ? t.trim() : `https://${t.trim()}`;
    setText('');
    const row = { id: crypto.randomUUID(), url, title: host, read: false, at: Date.now() };
    put(row);
    // The page's own title, once it answers. Without one the address reads well enough.
    void call<string>('link_title', { url }).then((title) => put({ ...row, title }), () => {});
  };
  const left = rows.filter((r) => !r.read).length;
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={BookOpen} title="Reading list">{left > 0 && <span className="num">{left}</span>}</Head>
      <form className="pt-1.5" onSubmit={(e) => (e.preventDefault(), add(text))}><input className="field" aria-label="Add a link" aria-invalid={bad} placeholder="Paste a link" value={text} onChange={(e) => (setText(e.target.value), setBad(false))} /></form>
      {bad && <p role="alert" className="pt-1 text-[0.76rem] text-dim">That is not a web address.</p>}
      <ul className="-mx-1.5 min-h-0 flex-1 overflow-auto pt-1">
        {!rows.length && <li className="px-1.5 pt-2 text-dim">Save pages here to read later.</li>}
        {[...rows].sort((a, b) => Number(a.read) - Number(b.read) || b.at - a.at).map((r) => (
          <li key={r.id} className="group flex items-center gap-1.5 rounded-lg px-1.5 hover:bg-fill">
            <button className="min-w-0 flex-1 py-1 text-left" title={r.url} onClick={() => { run('link_open', { url: r.url }); put({ ...r, read: true }); }}>
              <span className={`block truncate ${r.read ? 'text-dim' : ''}`}>{r.title}</span>
              <span className="block truncate text-[0.72rem] text-dim">{site(r.url)}</span>
            </button>
            <button className={`icon-btn sm ${r.read ? 'on' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`} aria-label={r.read ? `Mark ${r.title} unread` : `Mark ${r.title} read`} aria-pressed={r.read} onClick={() => put({ ...r, read: !r.read })}><Check size={14} weight="bold" /></button>
            <button className="icon-btn sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Delete ${r.title}`} onClick={() => remove(r.id)}><X size={13} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
