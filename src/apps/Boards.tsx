import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { ArrowSquareOut, Check, CopySimple, DownloadSimple, Export, Images, LinkSimple, MagicWand, Plus, Trash, X } from '@phosphor-icons/react';
import { boot, call, fileUrl, report, run } from '../lib/bridge';
import { between, masonry, type Spot } from '../lib/masonry';
import { fromLink, gather, IMAGE_TYPES, importPaths, isLink, type Gathered, type Pic } from '../lib/pics';
import { putRecords, useEvent, useRecords, type Row } from '../lib/store';
import { Editable } from '../ui/controls';
import { Frame, Start, useUndo } from '../ui/Frame';

interface Board {
  name: string;
}
export interface Pin extends Pic {
  board: string;
  note: string;
  tags: string[];
  source?: string;
  order: number;
}
type P = Row<Pin>;
const GAP = 14;
const byOrder = (a: P, b: P) => a.order - b.order;

export default function Boards() {
  const boards = useRecords<Board>('board');
  const pins = useRecords<Pin>('pin');
  const [cur, setCur] = useState<string | null>(boot.arg?.board ?? null);
  const [q, setQ] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [openPin, setOpenPin] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState<Gathered['page'] | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const undo = useUndo();
  useEvent<any>('app:arg', useCallback((a) => a?.board && setCur(a.board), []));

  const list = boards.rows ?? [];
  const board = list.find((b) => b.id === cur) ?? (cur === 'all' ? undefined : list[0]);
  const all = cur === 'all' || !board;
  const everything = pins.rows ?? [];
  const here = useMemo(() => everything.filter((p) => all || p.board === board!.id).sort(byOrder), [everything, all, board?.id]);
  const tags = useMemo(() => {
    const n = new Map<string, number>();
    here.forEach((p) => p.tags.forEach((t) => n.set(t, (n.get(t) ?? 0) + 1)));
    return [...n].sort((a, b) => b[1] - a[1]).map((t) => t[0]);
  }, [here]);
  useEffect(() => setTag(null), [board?.id, all]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = here.filter((p) => (!tag || p.tags.includes(tag)) && words.every((w) => `${p.note} ${p.tags.join(' ')} ${p.source ?? ''}`.toLowerCase().includes(w)));

  const create = (name: string) => {
    const id = boards.put({ name });
    setCur(id);
    return id;
  };
  const keep = (found: Gathered['pics']) => {
    if (!found.length) return;
    const to = board?.id ?? create('My board');
    const first = Math.min(0, ...everything.filter((p) => p.board === to).map((p) => p.order));
    // New ones go to the top, in the order they were given.
    void putRecords('pin', found.map((f, i) => ({ id: crypto.randomUUID(), board: to, file: f.file, thumb: f.thumb, w: f.w, h: f.h, source: f.source, note: '', tags: [], order: first - found.length + i })));
  };
  const take = (work: Promise<Gathered>) => {
    setBusy((n) => n + 1);
    work
      .then((g) => {
        keep(g.pics);
        if (g.page) setPage(g.page);
      }, report)
      .finally(() => setBusy((n) => n - 1));
  };
  const choose = () => void open({ multiple: true, filters: [{ name: 'Pictures', extensions: IMAGE_TYPES }] }).then((p) => p && take(importPaths(p).then((pics) => ({ pics }))), report);

  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, textarea') || !e.clipboardData) return;
      take(gather(e.clipboardData));
    };
    addEventListener('paste', paste);
    return () => removeEventListener('paste', paste);
  });

  const removePin = (p: P) => {
    pins.remove(p.id);
    setOpenPin(null);
    undo.offer('Picture removed.', () => pins.put(p));
  };
  const removeBoard = (b: Row<Board>) => {
    const inside = everything.filter((p) => p.board === b.id);
    inside.forEach((p) => pins.remove(p.id));
    boards.remove(b.id);
    setCur(null);
    undo.offer(`"${b.name}" deleted.`, () => {
      boards.put(b);
      void putRecords('pin', inside);
      setCur(b.id);
    });
  };
  const exportBoard = (b: Row<Board>) =>
    void open({ directory: true, title: 'Export the board into' }).then(async (into) => {
      if (into) undoable(await call<string>('board_export', { board: b.id, into }));
    }).catch(report);
  const [saved, setSaved] = useState<string | null>(null);
  const undoable = (path: string) => {
    setSaved(path);
    setTimeout(() => setSaved(null), 7000);
  };

  if (!boards.rows || !pins.rows) return <Frame title="Mood boards">{null}</Frame>;
  const current = shown.find((p) => p.id === openPin) ?? everything.find((p) => p.id === openPin);
  return (
    <Frame
      title="Mood boards"
      bar={list.length > 0 && <input className="field !w-64 !rounded-full !py-1" aria-label="Search notes and tags" placeholder="Search notes and tags" value={q} onChange={(e) => setQ(e.target.value)} />}
    >
      <div
        className="flex h-full"
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setOver(true);
        }}
        onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(gather(e.dataTransfer));
        }}
      >
        <Shelf boards={list} pins={everything} cur={all ? 'all' : board!.id} pick={(id) => { setCur(id); setQ(''); }} create={create} />
        <div className="relative min-w-0 flex-1">
          {!list.length && !everything.length ? (
            <Start icon={<Images size={48} weight="duotone" />} title="Start a mood board" action={<><button className="btn primary" onClick={choose}>Choose pictures</button><button className="btn" onClick={() => setAdding(true)}>Paste a link</button></>}>
              Drop pictures here from a folder or straight out of your browser. AURA keeps its own copies, so moving the originals changes nothing.
            </Start>
          ) : (
            <div className="flex h-full flex-col">
              <header className="flex flex-none items-center gap-2 px-6 pt-1 pb-3">
                {all ? <h2 className="display flex-1 text-[1.5rem] font-[300]">Everything</h2> : <Editable key={board!.id} label="Board name" value={board!.name} onCommit={(name) => name.trim() && boards.put({ ...board!, name: name.trim() })} className="display flex-1 truncate text-[1.5rem] font-[300]" />}
                {busy > 0 && <span className="text-dim">Adding</span>}
                <button className="btn primary" onClick={choose}><Plus size={15} /> Pictures</button>
                <button className="btn" onClick={() => setAdding(true)}><LinkSimple size={15} /> Link</button>
                {!all && <button className="icon-btn" aria-label="Export board" title="Save as a folder with a web page" disabled={!here.length} onClick={() => exportBoard(board!)}><Export size={18} /></button>}
                {!all && <button className="icon-btn" aria-label="Delete board" onClick={() => removeBoard(board!)}><Trash size={18} /></button>}
              </header>
              {tags.length > 0 && (
                <div className="flex flex-none gap-1.5 overflow-x-auto px-6 pb-3">
                  {tags.map((t) => <button key={t} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)} className={`rounded-full px-3 py-1 whitespace-nowrap transition-colors ${tag === t ? 'bg-accent text-(--on-accent)' : 'bg-fill hover:bg-fill2'}`}>{t}</button>)}
                </div>
              )}
              <Wall
                pins={shown}
                fixed={all || !!tag || words.length > 0}
                show={setOpenPin}
                move={(p, order) => pins.put({ ...p, order })}
                moveTo={(p, to) => { if (to !== p.board) pins.put({ ...p, board: to, order: Math.min(0, ...everything.filter((x) => x.board === to).map((x) => x.order)) - 1 }); }}
                empty={q || tag ? 'Nothing matches.' : 'This board is empty. Drop, paste or choose pictures.'}
              />
            </div>
          )}
          {over && <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-2xl bg-tint/80 text-[1.1rem] ring-2 ring-accent ring-inset">Drop to add{board && !all ? ` to ${board.name}` : ''}</div>}
          {undo.bar}
          {saved && <div role="status" className="rise absolute bottom-5 left-1/2 z-40 max-w-[90%] -translate-x-1/2 truncate rounded-full bg-tint px-5 py-2.5 shadow-xl ring-1 shadow-black/40 ring-line">Saved to {saved}</div>}
        </div>
        {adding && <LinkBox close={() => setAdding(false)} go={(url) => take(fromLink(url))} />}
        {page && <PagePicker page={page} close={() => setPage(null)} keep={(p) => { keep(p); setPage(null); }} />}
        {current && <Viewer key={current.id} pin={current} boards={list} list={shown} go={setOpenPin} put={pins.put} remove={() => removePin(current)} known={[...new Set(everything.flatMap((p) => p.tags))]} />}
      </div>
    </Frame>
  );
}

function Shelf({ boards, pins, cur, pick, create }: { boards: Row<Board>[]; pins: P[]; cur: string; pick: (id: string) => void; create: (name: string) => void }) {
  const [naming, setNaming] = useState(false);
  const covers = useMemo(() => {
    const m = new Map<string, P[]>();
    [...pins].sort(byOrder).forEach((p) => m.set(p.board, [...(m.get(p.board) ?? []), p]));
    return m;
  }, [pins]);
  return (
    <nav aria-label="Boards" className="flex w-46 flex-none flex-col gap-1.5 overflow-auto px-3 pb-4">
      {boards.length > 1 && <button aria-current={cur === 'all' || undefined} onClick={() => pick('all')} className={`rounded-lg px-2.5 py-1.5 text-left ${cur === 'all' ? 'bg-fill2' : 'text-dim hover:bg-fill'}`}>Everything <span className="num text-dim">{pins.length}</span></button>}
      {boards.map((b) => {
        const c = covers.get(b.id) ?? [];
        return (
          <button key={b.id} data-board={b.id} aria-current={cur === b.id || undefined} onClick={() => pick(b.id)} className={`rounded-xl p-1.5 text-left transition-colors ${cur === b.id ? 'bg-fill2' : 'hover:bg-fill'}`}>
            <span className="grid aspect-16/10 grid-cols-[2fr_1fr] grid-rows-2 gap-0.75 overflow-hidden rounded-lg">
              {[0, 1, 2].map((i) => <span key={i} className={`bg-fill bg-cover bg-center ${i ? '' : 'row-span-2'}`} style={c[i] && { backgroundImage: `url("${fileUrl(c[i].thumb)}")` }} />)}
            </span>
            <span className="flex items-baseline justify-between gap-2 px-1 pt-1.5"><span className="truncate">{b.name}</span><span className="num text-[0.72rem] text-dim">{c.length}</span></span>
          </button>
        );
      })}
      {naming ? (
        <form onSubmit={(e) => { e.preventDefault(); const n = new FormData(e.currentTarget).get('n')?.toString().trim(); if (n) create(n); setNaming(false); }}>
          <input name="n" autoFocus className="field" aria-label="Name of the new board" placeholder="Name" onBlur={() => setNaming(false)} onKeyDown={(e) => e.key === 'Escape' && setNaming(false)} />
        </form>
      ) : (
        <button className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-dim hover:bg-fill hover:text-ink" onClick={() => setNaming(true)}><Plus size={15} /> New board</button>
      )}
    </nav>
  );
}

const CAPTION = 44;
/** The pictures. Dragging one opens a space where it would land, or moves it to a board in the shelf. */
function Wall({ pins, fixed, show, move, moveTo, empty }: { pins: P[]; fixed: boolean; show: (id: string) => void; move: (p: P, order: number) => void; moveTo: (p: P, board: string) => void; empty: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, top: 0, h: 0 });
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; dx: number; dy: number; at: number; board: string | null } | null>(null);
  const start = useRef<{ x: number; y: number; id: string; spot: Spot } | null>(null);
  const look = () => {
    const b = box.current;
    if (b) setView({ w: b.clientWidth - 48, top: b.scrollTop, h: b.clientHeight });
  };
  useLayoutEffect(() => {
    look();
    const o = new ResizeObserver(look);
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  const order = useMemo(() => {
    if (!drag) return pins;
    const rest = pins.filter((p) => p.id !== drag.id);
    const me = pins.find((p) => p.id === drag.id);
    return me ? [...rest.slice(0, drag.at), me, ...rest.slice(drag.at)] : pins;
  }, [pins, drag?.id, drag?.at]);
  const { spots, height } = useMemo(() => masonry(order.map((p) => ({ w: p.w, h: p.h, extra: p.note ? CAPTION : 0 })), view.w, 210, GAP), [order, view.w]);

  const moving = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    if (!drag && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
    const r = box.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left - 24, e.clientY - r.top + box.current!.scrollTop];
    const to = (document.elementsFromPoint(e.clientX, e.clientY).find((n) => (n as HTMLElement).dataset?.board) as HTMLElement | undefined)?.dataset.board ?? null;
    let at = drag?.at ?? pins.findIndex((p) => p.id === s.id);
    if (!fixed && !to) {
      const hit = order.findIndex((p, i) => p.id !== s.id && x > spots[i].x && x < spots[i].x + spots[i].w && y > spots[i].y && y < spots[i].y + spots[i].h);
      if (hit >= 0) at = hit;
      else if (y > height) at = pins.length - 1;
    }
    // Keep going while the pointer rests near the top or bottom.
    if (e.clientY > r.bottom - 50) box.current!.scrollTop += 14;
    if (e.clientY < r.top + 50) box.current!.scrollTop -= 14;
    setDrag({ id: s.id, x: e.clientX, y: e.clientY, dx: s.x - s.spot.x, dy: s.y - s.spot.y, at, board: to });
  };
  const done = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    if (!drag) return void (e.type === 'pointerup' && show(s.id));
    setDrag(null);
    if (e.type !== 'pointerup') return;
    const me = pins.find((p) => p.id === s.id)!;
    if (drag.board) return moveTo(me, drag.board);
    const i = order.indexOf(me);
    if (!fixed && i !== pins.indexOf(me)) move(me, between(order[i - 1]?.order, order[i + 1]?.order));
  };

  if (!pins.length) return <p className="grid flex-1 place-items-center pb-16 text-dim" ref={box as any}>{empty}</p>;
  return (
    <div ref={box} className="min-h-0 flex-1 overflow-y-auto px-6 pb-8" onScroll={look}>
      <div className="relative" style={{ height }}>
        {order.map((p, i) => {
          const s = spots[i];
          // Far off screen nothing is drawn, so large boards stay quick.
          if (s.y > view.top + view.h + 900 || s.y + s.h < view.top - 900) return null;
          const held = drag?.id === p.id;
          const r = held ? box.current!.getBoundingClientRect() : null;
          return (
            <figure
              key={p.id}
              className={`group absolute top-0 left-0 m-0 touch-none ${held ? 'z-30' : ''}`}
              style={{
                width: s.w,
                height: s.h,
                transform: held ? `translate(${drag!.x - drag!.dx}px, ${drag!.y - drag!.dy}px) scale(${drag!.board ? 0.5 : 1.03}) rotate(1.2deg)` : `translate(${s.x}px, ${s.y}px)`,
                transformOrigin: held ? `${drag!.x - r!.left - 24 - (drag!.x - drag!.dx)}px ${drag!.y - r!.top + box.current!.scrollTop - (drag!.y - drag!.dy)}px` : undefined,
                transition: held ? 'none' : 'transform .32s var(--ease-out)',
                pointerEvents: held ? 'none' : undefined,
              }}
            >
              <button
                className="block w-full overflow-hidden rounded-2xl bg-fill text-left transition-shadow hover:shadow-lg hover:shadow-black/40"
                style={{ height: s.h - (p.note ? CAPTION : 0) }}
                aria-label={p.note || p.tags.join(', ') || 'Picture'}
                onPointerDown={(e) => {
                  if (e.button) return;
                  box.current!.setPointerCapture(e.pointerId);
                  start.current = { x: e.clientX, y: e.clientY, id: p.id, spot: s };
                }}
                onKeyDown={(e) => e.key === 'Enter' && show(p.id)}
              >
                <img src={fileUrl(p.thumb)} alt="" draggable={false} loading="lazy" className="size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
              </button>
              {p.note && <figcaption className="line-clamp-2 px-1.5 pt-1.5 text-[0.78rem] leading-tight text-dim">{p.note}</figcaption>}
            </figure>
          );
        })}
      </div>
      <PointerTrap box={box} move={moving} done={done} />
    </div>
  );
}

/** Follows the pointer on the scrolling area, which captures it during a drag. */
function PointerTrap({ box, move, done }: { box: React.RefObject<HTMLDivElement | null>; move: (e: any) => void; done: (e: any) => void }) {
  useEffect(() => {
    const b = box.current!;
    b.addEventListener('pointermove', move);
    b.addEventListener('pointerup', done);
    b.addEventListener('pointercancel', done);
    return () => {
      b.removeEventListener('pointermove', move);
      b.removeEventListener('pointerup', done);
      b.removeEventListener('pointercancel', done);
    };
  });
  return null;
}

function Overlay({ close, children, className = '' }: { close: () => void; children: React.ReactNode; className?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement).closest('textarea') && close();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });
  return (
    <div className="absolute inset-0 z-30 flex animate-[fade_.18s] bg-[rgb(var(--tint)/.965)]" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" className={className}>{children}</div>
    </div>
  );
}

function LinkBox({ close, go }: { close: () => void; go: (url: string) => void }) {
  const [v, set] = useState('');
  return (
    <Overlay close={close} className="rise m-auto w-104 rounded-2xl bg-tint p-5 shadow-2xl ring-1 shadow-black/50 ring-line">
      <h3 className="display mb-1 text-lg">Add from the web</h3>
      <p className="mb-3 text-dim">Paste the address of a picture, or of a page to choose from its pictures.</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (isLink(v)) { go(v.trim()); close(); } }}>
        <input autoFocus className="field" aria-label="Address" placeholder="https://" value={v} onChange={(e) => set(e.target.value)} />
        <button className="btn primary" disabled={!isLink(v)}>Add</button>
      </form>
    </Overlay>
  );
}

function PagePicker({ page, close, keep }: { page: NonNullable<Gathered['page']>; close: () => void; keep: (p: Gathered['pics']) => void }) {
  const [got, setGot] = useState<Pic[]>([]);
  const [left, setLeft] = useState(page.links.length);
  const [on, setOn] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    const links = [...page.links];
    // A few at a time, to be polite to the site.
    const worker = async () => {
      for (let l = links.shift(); l && live; l = links.shift()) {
        const p = await call<Pic>('picture_fetch', { url: l }).catch(() => null);
        if (!live) return;
        // Icons and spacers are not what anyone came for.
        if (p && p.w >= 180 && p.h >= 140) setGot((g) => (g.some((x) => x.file === p.file) ? g : [...g, p]));
        setLeft((n) => n - 1);
      }
    };
    for (let i = 0; i < 4; i++) void worker();
    return () => void (live = false);
  }, [page]);
  const { spots, height } = masonry(got.map((p) => ({ ...p, extra: 0 })), 760, 170, 10);
  return (
    <Overlay close={close} className="rise m-auto flex max-h-[88%] w-208 flex-col rounded-2xl bg-tint p-5 shadow-2xl ring-1 shadow-black/50 ring-line">
      <h3 className="display truncate text-lg">{page.title || page.url}</h3>
      <p className="mb-3 text-dim">{left > 0 ? `Looking at ${left} more` : got.length ? 'Choose the ones to keep.' : 'No pictures large enough were found on that page.'}</p>
      <div className="min-h-40 flex-1 overflow-auto">
        <div className="relative" style={{ height }}>
          {got.map((p, i) => {
            const s = spots[i];
            const sel = on.has(p.file);
            return (
              <button key={p.file} aria-pressed={sel} aria-label={`Picture ${i + 1}`} className={`absolute overflow-hidden rounded-xl ${sel ? 'ring-3 ring-accent ring-inset' : ''}`} style={{ left: s.x, top: s.y, width: s.w, height: s.h }} onClick={() => setOn((o) => { const n = new Set(o); n.delete(p.file) || n.add(p.file); return n; })}>
                <img src={fileUrl(p.thumb)} alt="" draggable={false} className={`size-full object-cover ${sel ? 'scale-95 rounded-lg' : ''} transition-transform`} />
                {sel && <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-accent text-(--on-accent)"><Check size={14} weight="bold" /></span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex justify-end gap-2 pt-4">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!on.size} onClick={() => keep(got.filter((p) => on.has(p.file)).map((p) => ({ ...p, source: page.url })))}>Add {on.size || ''}</button>
      </div>
    </Overlay>
  );
}

export const savePicture = (file: string, name = 'picture') => {
  const ext = file.split('.').pop()!;
  void save({ defaultPath: `${name}.${ext}`, filters: [{ name: 'Picture', extensions: [ext, ...['png', 'jpg', 'webp'].filter((e) => e !== ext)] }] }).then((path) => (path ? call('picture_export', { file, path }) : undefined)).catch(report);
};

function Viewer({ pin, boards, list, go, put, remove, known }: { pin: P; boards: Row<Board>[]; list: P[]; go: (id: string | null) => void; put: (p: P) => void; remove: () => void; known: string[] }) {
  const [tag, setTag] = useState('');
  const i = list.indexOf(pin);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      const n = e.key === 'ArrowRight' ? list[i + 1] : e.key === 'ArrowLeft' ? list[i - 1] : null;
      if (n) go(n.id);
      if (e.key === 'Delete') remove();
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });
  const addTag = (t: string) => {
    const v = t.trim().replace(/^#/, '').toLowerCase();
    if (v && !pin.tags.includes(v)) put({ ...pin, tags: [...pin.tags, v] });
    setTag('');
  };
  const close = () => go(null);
  return (
    <Overlay close={close} className="flex size-full">
      <div className="grid min-w-0 flex-1 place-items-center p-6" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <img src={fileUrl(pin.file)} alt={pin.note} draggable={false} className="rise max-h-full max-w-full min-h-0 rounded-2xl object-contain shadow-2xl shadow-black/50" style={{ maxHeight: 'calc(100vh - 6.5rem)' }} />
      </div>
      <aside className="flex w-76 flex-none flex-col gap-4 overflow-auto border-l border-line p-5">
        <div className="flex items-center justify-between">
          <span className="num text-dim">{pin.w} by {pin.h}</span>
          <button className="icon-btn" aria-label="Close picture" onClick={close}><X size={17} /></button>
        </div>
        <Editable area label="Description" placeholder="Describe it" value={pin.note} onCommit={(note) => put({ ...pin, note })} className="field min-h-28 leading-relaxed" />
        <div>
          <div className="mb-2 flex flex-wrap gap-1.5">{pin.tags.map((t) => <button key={t} className="flex items-center gap-1.5 rounded-full bg-fill py-1 pr-2 pl-3 hover:bg-fill2" aria-label={`Remove tag ${t}`} onClick={() => put({ ...pin, tags: pin.tags.filter((x) => x !== t) })}>{t}<X size={11} /></button>)}</div>
          <form onSubmit={(e) => { e.preventDefault(); addTag(tag); }}>
            <input className="field" aria-label="Add a tag" placeholder="Add a tag" list="tags" value={tag} onChange={(e) => set(e.target.value)} />
            <datalist id="tags">{known.filter((t) => !pin.tags.includes(t)).map((t) => <option key={t} value={t} />)}</datalist>
          </form>
        </div>
        {boards.length > 1 && (
          <label className="flex items-center gap-3 text-dim">Board
            <select className="field" value={pin.board} onChange={(e) => put({ ...pin, board: e.target.value })}>{boards.map((b) => <option key={b.id} value={b.id} className="bg-tint">{b.name}</option>)}</select>
          </label>
        )}
        {pin.source && <p className="truncate text-[0.78rem] text-dim" title={pin.source}>From {URL.canParse(pin.source) ? new URL(pin.source).hostname : pin.source}</p>}
        <div className="menu mt-auto !px-0">
          {pin.source && <button onClick={() => run('link_open', { url: pin.source })}><ArrowSquareOut size={17} /> Open where it came from</button>}
          <button onClick={() => run('tool_open', { id: 'images', arg: { file: pin.file, thumb: pin.thumb, w: pin.w, h: pin.h } })}><MagicWand size={17} /> Edit in image tools</button>
          <button onClick={() => void call('picture_copy', { file: pin.file }).catch(report)}><CopySimple size={17} /> Copy picture</button>
          <button onClick={() => savePicture(pin.file, pin.note.slice(0, 40).replace(/[<>:"/\\|?*\n]/g, ' ').trim() || 'picture')}><DownloadSimple size={17} /> Save a copy</button>
          <button onClick={remove}><Trash size={17} /> Remove from board</button>
        </div>
      </aside>
    </Overlay>
  );
  function set(v: string) {
    // Choosing a suggestion adds it straight away.
    known.includes(v) && !tag.startsWith(v) ? addTag(v) : setTag(v);
  }
}
