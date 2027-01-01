import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { CopySimple, FolderOpen, MagnifyingGlass } from '@phosphor-icons/react';
import { boot, call, fileUrl, report, run } from '../lib/bridge';
import { bytes } from '../lib/time';
import { files, patch, useEvent } from '../lib/store';
import { Segmented } from '../ui/controls';
import { Frame, Start } from '../ui/Frame';

interface Hit {
  id: number;
  name: string;
  folder: string;
  kind: 'files' | 'folders' | 'pictures' | 'videos' | 'music' | 'documents';
  size: number;
  at: number;
}
const kinds = [
  { id: 'all', name: 'Everything' },
  { id: 'files', name: 'Files' },
  { id: 'folders', name: 'Folders' },
  { id: 'pictures', name: 'Pictures' },
  { id: 'videos', name: 'Videos' },
  { id: 'music', name: 'Music' },
  { id: 'documents', name: 'Documents' },
];
const sorts = [['best', 'Best match'], ['newest', 'Newest'], ['largest', 'Largest'], ['name', 'Name']];

const date = (t: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(t);

/** The name with the searched words picked out. */
function Marked({ name, words }: { name: string; words: string[] }) {
  if (!words.length) return <>{name}</>;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const out: ReactNode[] = name.split(new RegExp(`(${esc})`, 'i')).map((p, i) => (i % 2 ? <b key={i} className="font-[550] text-accent">{p}</b> : p));
  return <>{out}</>;
}

const icons = new Map<string, Promise<string>>();
function FileIcon({ hit, size }: { hit: Hit; size: number }) {
  const [src, set] = useState<string>();
  const ext = hit.kind === 'folders' ? '/' : (hit.name.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase();
  const key = ['.exe', '.lnk', '.ico', '.url'].includes(ext) ? String(hit.id) : ext;
  useEffect(() => {
    let live = true;
    if (!icons.has(key)) icons.set(key, call<string>('files_icon', { id: hit.id }).then(fileUrl));
    icons.get(key)!.then((u) => live && set(u), () => icons.delete(key));
    return () => void (live = false);
  }, [key]);
  return src ? <img src={src} alt="" draggable={false} style={{ width: size, height: size }} className="flex-none object-contain" /> : <span className="flex-none" style={{ width: size, height: size }} />;
}

function Cover({ hit }: { hit: Hit }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, set] = useState<string | null>();
  useEffect(() => {
    // Only for tiles that scroll into view.
    const o = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      o.disconnect();
      call<{ image: string | null }>('files_preview', { id: hit.id, size: 256 }).then((p) => set(p.image && fileUrl(p.image)), () => set(null));
    });
    o.observe(ref.current!);
    return () => o.disconnect();
  }, [hit.id]);
  return <span ref={ref} className="grid aspect-4/3 w-full place-items-center overflow-hidden rounded-lg bg-fill">{src ? <img src={src} alt="" draggable={false} className="size-full object-cover" /> : src === null && <FileIcon hit={hit} size={44} />}</span>;
}

function Details({ hit }: { hit: Hit }) {
  const [p, set] = useState<{ image: string | null; text: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    set(null);
    // Moving quickly through the list should not read every file on the way.
    const t = setTimeout(() => call<any>('files_preview', { id: hit.id, size: 640 }).then((v) => live && set(v), () => live && set({ image: null, text: null })), 90);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [hit.id]);
  const act = (action: string) => run('files_do', { id: hit.id, action });
  const row = (k: string, v: ReactNode) => <div className="flex justify-between gap-3 py-1"><dt className="text-dim">{k}</dt><dd className="num text-right break-words">{v}</dd></div>;
  return (
    <aside aria-label="Details" className="flex w-68 flex-none flex-col overflow-auto border-l border-line p-4">
      <div className="mb-3 grid h-44 flex-none place-items-center overflow-hidden rounded-xl bg-fill">
        {p?.image ? <img src={fileUrl(p.image)} alt="" draggable={false} className="size-full object-contain" /> : p?.text != null ? <pre className="size-full overflow-hidden p-2.5 text-[0.62rem] leading-snug whitespace-pre-wrap text-dim">{p.text || 'Empty file'}</pre> : p && <FileIcon hit={hit} size={64} />}
      </div>
      <div className="mb-2 text-[0.92rem] leading-snug font-[450] [overflow-wrap:anywhere]">{hit.name}</div>
      <dl className="divide-y divide-line text-[0.78rem]">
        {row('Type', hit.kind === 'folders' ? 'Folder' : (hit.name.match(/\.([^.]+)$/)?.[1].toUpperCase() ?? 'File'))}
        {hit.kind !== 'folders' && row('Size', bytes(hit.size))}
        {row('Modified', date(hit.at))}
      </dl>
      <p className="mt-2 text-[0.76rem] text-dim [overflow-wrap:anywhere]">{hit.folder}</p>
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <button className="btn primary flex-1" onClick={() => act('open')}>Open</button>
        <button className="btn" title="Show in folder (Ctrl+Enter)" aria-label="Show in folder" onClick={() => act('reveal')}><FolderOpen size={17} /></button>
        <button className="btn" title="Copy its location" aria-label="Copy its location" onClick={() => act('copy')}><CopySimple size={17} /></button>
      </div>
    </aside>
  );
}

export default function Search() {
  const index = files.use();
  const [q, setQ] = useState<string>(boot.arg?.text ?? '');
  const [kind, setKind] = useState('all');
  const [sort, setSort] = useState('best');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [at, setAt] = useState(0);
  const [turn, again] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const asked = useRef(0);

  useEffect(() => {
    if (index.state === 'off') return;
    const n = ++asked.current;
    const t = setTimeout(() => {
      call<{ hits: Hit[]; stale: boolean }>('files_find', { text: q, kind, sort }).then((r) => {
        if (n !== asked.current || r.stale) return;
        setHits(r.hits);
      }, report);
    }, 40);
    return () => clearTimeout(t);
  }, [q, kind, sort, turn, index.state === 'off', index.state === 'ready']);
  useEffect(() => setAt(0), [q, kind, sort]);
  // While the list is still being built, and when files change, the answer can improve.
  useEvent('files:changed', useCallback(() => again((n) => n + 1), []));
  useEffect(() => {
    if (index.state !== 'building') return;
    const t = setInterval(() => again((n) => n + 1), 2500);
    return () => clearInterval(t);
  }, [index.state]);
  useEffect(() => void list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [at]);

  const grid = kind === 'pictures' || kind === 'videos';
  const cur = hits?.[Math.min(at, hits.length - 1)];
  const words = q.split('\\').pop()!.split(/\s+/).filter(Boolean);
  const keys = (e: React.KeyboardEvent) => {
    const wide = grid ? Math.max(1, getComputedStyle(list.current!.firstElementChild!).gridTemplateColumns.split(' ').length) : 1;
    const step = { ArrowDown: wide, ArrowUp: -wide, ...(grid && { ArrowRight: 1, ArrowLeft: -1 }) }[e.key];
    if (step && hits?.length) {
      e.preventDefault();
      setAt(Math.max(0, Math.min(hits.length - 1, at + step)));
    } else if (e.key === 'Enter' && cur) run('files_do', { id: cur.id, action: e.ctrlKey ? 'reveal' : 'open' });
    else if (e.key === 'Escape') q ? setQ('') : void getCurrentWindow().close();
  };

  if (index.state === 'off')
    return (
      <Frame title="Search files">
        <Start icon={<MagnifyingGlass size={46} weight="duotone" />} title="Find any file by name" action={<button className="btn primary" onClick={() => patch({ files: { enabled: true } })}>Start</button>}>
          AURA makes a list of the file names on your drives, which takes a few minutes in the background, and then keeps it up to date. It stays on this PC and file contents are not read.
        </Start>
      </Frame>
    );
  return (
    <Frame title="Search files">
      <div className="flex h-full flex-col" onKeyDown={keys}>
        <div className="flex items-center gap-3 px-4 pb-3">
          <label className="field flex flex-1 items-center gap-2.5 !rounded-xl !px-3.5 !py-2.5 text-[1rem] focus-within:shadow-[0_0_0_1.5px_rgb(var(--accent))]">
            <MagnifyingGlass size={19} className="flex-none text-dim" />
            <input ref={input} autoFocus aria-label="Search" placeholder="Type part of a name" spellCheck={false} className="w-full bg-transparent outline-none" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        <div className="flex items-center gap-3 px-4 pb-2.5">
          <Segmented label="Kind" value={kind} options={kinds} onChange={(v) => { setKind(v); input.current?.focus(); }} />
          <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value)} className="field ml-auto !w-auto">
            {sorts.map(([id, name]) => <option key={id} value={id} className="bg-tint">{name}</option>)}
          </select>
        </div>
        <div className="flex min-h-0 flex-1 border-t border-line">
          <div ref={list} role="listbox" aria-label="Results" className="min-w-0 flex-1 overflow-auto p-2">
            {!q && hits && hits.length > 0 && sort === 'best' && <p className="px-2 pt-1 pb-1.5 text-[0.76rem] text-dim">Recently changed</p>}
            {hits?.length === 0 && <p className="p-6 text-center text-dim">{index.state === 'building' ? 'Nothing yet. The list is still being built.' : q ? `Nothing is named "${q}".` : 'Nothing here yet.'}</p>}
            <div className={grid ? 'grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2.5 p-1.5' : ''}>
              {hits?.map((h, i) => {
                const on = h === cur;
                const common = { role: 'option', 'aria-selected': on, onClick: () => setAt(i), onDoubleClick: () => run('files_do', { id: h.id, action: 'open' }), title: `${h.folder}\\${h.name}` };
                return grid ? (
                  <div key={h.id} {...common} className={`rounded-xl p-1 ${on ? 'bg-fill2 shadow-[0_0_0_1.5px_rgb(var(--accent))]' : 'hover:bg-fill'}`}>
                    <Cover hit={h} />
                    <span className="block truncate px-1 pt-1 text-[0.72rem]"><Marked name={h.name} words={words} /></span>
                  </div>
                ) : (
                  <div key={h.id} {...common} className={`flex h-11.5 items-center gap-3 rounded-lg px-2.5 ${on ? 'bg-fill2' : 'hover:bg-fill'}`}>
                    <FileIcon hit={h} size={26} />
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate"><Marked name={h.name} words={words} /></span>
                      <span className="block truncate text-[0.72rem] text-dim" dir="rtl"><bdi>{h.folder}</bdi></span>
                    </span>
                    <span className="num w-16 flex-none text-right text-[0.74rem] text-dim">{h.kind === 'folders' ? '' : bytes(h.size)}</span>
                    <span className="num w-22 flex-none text-right text-[0.74rem] text-dim">{date(h.at)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {cur && <Details key={cur.id} hit={cur} />}
        </div>
        <div role="status" className="num flex h-7 flex-none items-center justify-between border-t border-line px-4 text-[0.72rem] text-dim">
          <span>{index.state === 'building' ? `Building the list, ${index.count.toLocaleString()} names so far` : index.state === 'checking' ? 'Checking for changes' : `${index.count.toLocaleString()} names`}</span>
          <span>Enter to open, Ctrl+Enter to show in its folder</span>
        </div>
      </div>
    </Frame>
  );
}
