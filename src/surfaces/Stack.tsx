import { useEffect, useState } from 'react';
import { ArrowSquareOut, File as FileIcon, Folder, SortAscending, X } from '@phosphor-icons/react';
import { call, fileUrl, report, run } from '../lib/bridge';
import { patch } from '../lib/store';
import { bytes } from '../lib/time';

export interface Folded {
  files: { name: string; dir: boolean; size: number; at: number }[];
  total: number;
}

/** Shortcuts are shown as Windows shows them, without their ending. */
const shown = (name: string) => name.replace(/\.(lnk|url)$/i, '');

function Picture({ id, name, at, dir }: { id: string; name: string; at: number; dir: boolean }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    void call<string>('stack_picture', { id, name }).then((p) => live && set(fileUrl(p)), (e) => live && console.error(`no picture of ${name}: ${e}`));
    return () => void (live = false);
  }, [id, name, at]);
  if (src) return <img src={src} alt="" draggable={false} className="size-12 rounded object-contain" />;
  const Icon = dir ? Folder : FileIcon;
  return <Icon size={36} weight="duotone" />;
}

const W = 372;
/** What is in a pinned folder, above the dock. Click to open, or drag a file out into another program. */
export function Stack({ id, title, first, sort, at, edge, offset, close }: { id: string; title: string; first: Folded; sort: string; at: number; edge: string; offset: number; close: () => void }) {
  const [list, setList] = useState(first);
  useEffect(() => {
    let live = true;
    void call<Folded | null>('stack_list', { id, sort }).then((l) => live && l && setList(l), report);
    return () => void (live = false);
  }, [sort]);
  const vertical = edge === 'left' || edge === 'right';
  const H = Math.min(vertical ? 420 : innerHeight - offset - 10, 62 + Math.max(1, Math.ceil(list.files.length / 4)) * 96 + (list.total > list.files.length ? 30 : 0));
  const pos = vertical ? { top: Math.max(8, Math.min(innerHeight - H - 8, at - H / 2)), [edge]: offset } : { left: Math.max(8, Math.min(innerWidth - W - 8, at - W / 2)), [edge]: offset };
  const open = (name: string, reveal = false) => {
    run('stack_open', { id, name, reveal });
    close();
  };
  const all = () => {
    run('dock_launch', { id });
    close();
  };
  return (
    <section aria-label={title} className="absolute" style={{ ...pos, width: W, height: H } as any} onPointerDown={(v) => v.stopPropagation()}>
      <div className="rise flex size-full flex-col rounded-(--radius) bg-tint p-2 shadow-xl shadow-black/40">
        <header className="flex flex-none items-center gap-1 pb-1 pl-2">
          <h2 className="min-w-0 flex-1 truncate text-[0.86rem]">{title}</h2>
          <button className="flex items-center gap-1 rounded-full px-2 py-1 text-[0.74rem] text-dim hover:bg-fill hover:text-ink" onClick={() => patch({ dock: { stackSort: sort === 'name' ? 'new' : 'name' } })}>
            <SortAscending size={14} /> {sort === 'name' ? 'By name' : 'Newest first'}
          </button>
          <button className="icon-btn sm" aria-label="Open in File Explorer" title="Open in File Explorer" onClick={all}><ArrowSquareOut size={15} /></button>
          <button className="icon-btn sm" aria-label="Close" onClick={close}><X size={14} /></button>
        </header>
        {list.files.length ? (
          <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-4 gap-0.5 overflow-auto">
            {list.files.map((f) => (
              <li key={f.name}>
                <button
                  draggable
                  onDragStart={(e) => {
                    // Windows carries the real file; the browser's own drag only carries a picture of it.
                    e.preventDefault();
                    run('stack_drag', { id, name: f.name });
                  }}
                  onClick={() => open(f.name)}
                  onContextMenu={() => open(f.name, true)}
                  title={`${f.name}${f.dir ? '' : `\n${bytes(f.size)}`}\nRight-click to show it in its folder, or drag it out`}
                  className="flex h-[94px] w-full flex-col items-center gap-1 rounded-xl px-1 pt-2 text-accent hover:bg-fill"
                >
                  <span className="grid size-12 flex-none place-items-center"><Picture id={id} {...f} /></span>
                  <span className="line-clamp-2 w-full text-center text-[0.72rem] leading-tight text-ink [overflow-wrap:anywhere]">{shown(f.name)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="grid flex-1 place-items-center text-[0.82rem] text-dim">This folder is empty.</p>
        )}
        {list.total > list.files.length && <button className="flex-none rounded-lg py-1.5 text-[0.76rem] text-dim hover:bg-fill hover:text-ink" onClick={all}>{(list.total - list.files.length).toLocaleString()} more in File Explorer</button>}
      </div>
    </section>
  );
}
