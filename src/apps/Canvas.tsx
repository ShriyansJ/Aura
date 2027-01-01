import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { ArrowUpRight, ArrowUUpLeft, ArrowUUpRight, CaretDown, Circle, CornersOut, Cursor, Eraser, Export, Hand, ImageSquare, LineSegment, Minus, Note, PencilSimple, Pen, Plus, Rectangle, TextT, Trash, type Icon } from '@phosphor-icons/react';
import { call, fileUrl, report } from '../lib/bridge';
import { around, boxOf, drawItem, erase, fitted, font, inkOn, loaded, meets, paint, papers, place, scaled, shifted, tidy, touches, zoomed, type Box, type Item, type Paper, type View } from '../lib/ink';
import { addBlob, gather, IMAGE_TYPES, importPaths, type Pic } from '../lib/pics';
import { Editable, Slider } from '../ui/controls';
import { Frame, useUndo } from '../ui/Frame';

type Tool = 'select' | 'hand' | 'pen' | 'pencil' | 'eraser' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text';
const tools: ([Tool, string, Icon, string] | null)[] = [
  ['select', 'Select and move', Cursor, 'V'],
  ['hand', 'Pan (or hold Space)', Hand, 'H'],
  null,
  ['pen', 'Pen', Pen, 'P'],
  ['pencil', 'Pencil', PencilSimple, 'N'],
  ['eraser', 'Eraser', Eraser, 'E'],
  null,
  ['line', 'Line', LineSegment, 'L'],
  ['arrow', 'Arrow', ArrowUpRight, 'A'],
  ['rect', 'Rectangle', Rectangle, 'R'],
  ['ellipse', 'Ellipse', Circle, 'O'],
  ['text', 'Text', TextT, 'T'],
];
const COLORS = ['', '#e5484d', '#f08c2e', '#e8b923', '#3fa65c', '#3b82d6', '#8b5bd6', '#e0609a'];
const uid = () => crypto.randomUUID().slice(0, 8);

interface Row {
  id: string;
  name: string;
  paper: Paper;
  thumb: string | null;
  updated: number;
}
interface Doc {
  id: string;
  name: string;
  paper: Paper;
  items: Item[];
  view: View | null;
}
const blank = (paper: Paper = 'white'): Doc => ({ id: crypto.randomUUID(), name: 'Untitled', paper, items: [], view: null });

export default function Canvas() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [shelf, setShelf] = useState(false);
  const flush = useRef<() => Promise<void>>(async () => {});
  const undo = useUndo();
  const list = () => call<Row[]>('canvas_list').then((r) => (setRows(r), r));
  const show = async (id: string) => {
    await flush.current();
    const r = (await list()).find((r) => r.id === id);
    const body = JSON.parse((await call<string | null>('canvas_get', { id })) ?? '{}');
    if (r) setDoc({ id, name: r.name, paper: r.paper in papers ? r.paper : 'white', items: body.items ?? [], view: body.view ?? null });
    setShelf(false);
  };
  useEffect(() => void list().then((r) => (r[0] ? show(r[0].id) : setDoc(blank()))).catch(report), []);
  const remove = async (r: Row) => {
    const body = await call<string | null>('canvas_get', { id: r.id });
    await call('canvas_delete', { id: r.id });
    const left = await list();
    if (doc?.id === r.id) {
      // What is on screen must not save itself back.
      flush.current = async () => {};
      left[0] ? await show(left[0].id) : setDoc(blank());
    }
    undo.offer(`"${r.name}" deleted.`, () => void call('canvas_put', { ...r, doc: body }).then(() => show(r.id)).catch(report));
  };
  return (
    <Frame
      title="Canvas"
      beforeClose={useCallback(() => flush.current(), [])}
      bar={doc && (
        <div className="flex items-center gap-1">
          <Editable key={doc.id} label="Canvas name" value={doc.name} onCommit={(name) => name.trim() && setDoc({ ...doc, name: name.trim() })} className="w-40 rounded-lg px-2 py-1 hover:bg-fill focus:bg-fill" />
          <button className="btn !py-1" aria-expanded={shelf} onClick={() => void flush.current().then(list).then(() => setShelf(!shelf))}>All canvases <CaretDown size={12} /></button>
        </div>
      )}
    >
      {doc && <Surface key={doc.id} doc={doc} change={setDoc} flush={flush} />}
      {shelf && (
        <div className="absolute inset-0 z-30" onPointerDown={(e) => e.target === e.currentTarget && setShelf(false)}>
          <div className="rise absolute top-1 left-22 grid max-h-[80%] w-140 max-w-[90%] grid-cols-3 gap-3 overflow-auto rounded-2xl bg-tint p-4 shadow-2xl ring-1 shadow-black/50 ring-line">
            <button className="grid min-h-30 place-items-center rounded-xl border border-dashed border-line text-dim hover:bg-fill hover:text-ink" onClick={() => void flush.current().then(() => { setDoc(blank(doc?.paper)); setShelf(false); })}><span className="grid justify-items-center gap-1"><Plus size={20} /> New canvas</span></button>
            {rows?.map((r) => (
              <div key={r.id} className="group relative">
                <button className={`block w-full overflow-hidden rounded-xl text-left ${doc?.id === r.id ? 'ring-2 ring-accent' : 'hover:ring-1 hover:ring-dim'}`} onClick={() => void show(r.id).catch(report)}>
                  <span className="block aspect-16/10 bg-cover" style={{ backgroundColor: papers[r.paper]?.back, backgroundImage: r.thumb ? `url("${r.thumb}")` : undefined }} />
                  <span className="block truncate px-2 py-1.5">{r.name}</span>
                </button>
                <button className="icon-btn sm absolute top-1.5 right-1.5 !bg-tint opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Delete ${r.name}`} onClick={() => void remove(r).catch(report)}><Trash size={13} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
      {undo.bar}
    </Frame>
  );
}

const pill = 'absolute z-10 flex rounded-2xl bg-[rgb(var(--tint)/.94)] p-1.5 shadow-lg ring-1 shadow-black/25 ring-line';

function Surface({ doc, change, flush }: { doc: Doc; change: (d: Doc) => void; flush: React.RefObject<() => Promise<void>> }) {
  const box = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const view = useRef<View>(doc.view ?? { x: 0, y: 0, k: 1 });
  const items = useRef(doc.items);
  const past = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const live = useRef<Item | null>(null);
  const [, redraw] = useState(0);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('');
  const [width, setWidth] = useState(5);
  const [picked, setPicked] = useState<string[]>([]);
  const [area, setArea] = useState<Box | null>(null);
  const [typing, setTyping] = useState<{ id: string | null; x: number; y: number; size: number; color: string; text: string } | null>(null);
  const [space, setSpace] = useState(false);
  const [papering, setPapering] = useState(false);
  const pointer = useRef<[number, number]>([0, 0]);
  const look = { paper: doc.paper, url: fileUrl, ready: () => draw() };
  const lookRef = useRef(look);
  lookRef.current = look;

  // Painting ------------------------------------------------------------------------------------------------
  const asked = useRef(0);
  const draw = () => {
    if (asked.current) return;
    asked.current = requestAnimationFrame(() => {
      asked.current = 0;
      const c = base.current?.getContext('2d');
      if (!c) return;
      const { w, h } = size.current;
      const hidden = typing?.id;
      paint(c, hidden ? items.current.filter((i) => i.id !== hidden) : items.current, view.current, w, h, devicePixelRatio, lookRef.current);
      over();
    });
  };
  /** The layer above holds only what is being drawn, so a long drawing is not repainted for every new point. */
  const over = () => {
    const c = top.current?.getContext('2d');
    if (!c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    if (!live.current) return;
    place(c, view.current, devicePixelRatio);
    drawItem(c, live.current, lookRef.current, true);
  };
  useLayoutEffect(() => {
    const fit = () => {
      const r = box.current!.getBoundingClientRect();
      const first = !size.current.w;
      size.current = { w: r.width, h: r.height };
      for (const c of [base.current!, top.current!]) {
        c.width = Math.round(r.width * devicePixelRatio);
        c.height = Math.round(r.height * devicePixelRatio);
      }
      if (first && !doc.view) view.current = fitted(items.current, r.width, r.height);
      draw();
    };
    fit();
    const o = new ResizeObserver(fit);
    o.observe(box.current!);
    void document.fonts.ready.then(draw);
    return () => o.disconnect();
  }, []);
  useEffect(draw, [doc.paper, typing]);

  // Saving --------------------------------------------------------------------------------------------------
  const dirty = useRef(false);
  const timer = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const store = useCallback(async () => {
    clearTimeout(timer.current);
    // An untouched page is not worth keeping.
    if (!dirty.current) return;
    dirty.current = false;
    const d = docRef.current;
    const c = document.createElement('canvas');
    [c.width, c.height] = [400, 250];
    paint(c.getContext('2d')!, items.current, fitted(items.current, 400, 250, 14), 400, 250, 1, lookRef.current);
    await call('canvas_put', { id: d.id, name: d.name, paper: d.paper, thumb: c.toDataURL('image/webp', 0.75), doc: `{"items":${tidy(items.current)},"view":${JSON.stringify(view.current)}}` }).catch((e) => {
      dirty.current = true;
      report(e);
    });
  }, []);
  const soon = () => {
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(store, 700);
  };
  useEffect(() => {
    flush.current = store;
    return () => clearTimeout(timer.current);
  }, [store]);
  const seen = useRef([doc.name, doc.paper]);
  useEffect(() => {
    if (seen.current[0] === doc.name && seen.current[1] === doc.paper) return;
    seen.current = [doc.name, doc.paper];
    soon();
  }, [doc.name, doc.paper]);

  // Changing ------------------------------------------------------------------------------------------------
  const commit = (next: Item[], from = items.current) => {
    if (next === from) return;
    past.current = [...past.current.slice(-199), from];
    future.current = [];
    items.current = next;
    draw();
    redraw((n) => n + 1);
    soon();
  };
  const step = (a: React.RefObject<Item[][]>, b: React.RefObject<Item[][]>) => {
    const to = a.current.at(-1);
    if (!to) return;
    a.current = a.current.slice(0, -1);
    b.current = [...b.current, items.current];
    items.current = to;
    setPicked((p) => p.filter((id) => to.some((i) => i.id === id)));
    draw();
    redraw((n) => n + 1);
    soon();
  };
  const undo = () => step(past, future);
  const redo = () => step(future, past);
  const look2 = (v: View) => {
    view.current = v;
    draw();
    redraw((n) => n + 1);
    // Where you were is saved with the next change, not on its own.
  };
  const toCanvas = (sx: number, sy: number): [number, number] => [view.current.x + sx / view.current.k, view.current.y + sy / view.current.k];
  const addPics = (pics: Pic[], at?: [number, number]) => {
    if (!pics.length) return;
    const { w, h } = size.current;
    let [x, y] = at ?? toCanvas(w / 2, h / 2);
    const fresh = pics.map<Item>((p) => {
      const k = Math.min(1, 420 / view.current.k / Math.max(p.w, p.h));
      const i: Item = { t: 'image', id: uid(), x: x - (p.w * k) / 2, y: y - (p.h * k) / 2, w: p.w * k, h: p.h * k, file: p.file };
      x += p.w * k + 20;
      return i;
    });
    commit([...items.current, ...fresh]);
    setTool('select');
    setPicked(fresh.map((i) => i.id));
  };
  const finishText = (text: string) => {
    const t = typing;
    setTyping(null);
    if (!t) return;
    const body = text.replace(/\s+$/, '');
    const old = items.current.find((i) => i.id === t.id);
    if (old?.t === 'text' && old.text === body) return;
    const rest = items.current;
    if (old) commit(body ? rest.map((i) => (i === old ? { ...old, text: body } : i)) : rest.filter((i) => i !== old));
    else if (body) commit([...rest, { t: 'text', id: uid(), x: t.x, y: t.y, size: t.size, color: t.color, text: body }]);
  };
  const chosen = items.current.filter((i) => picked.includes(i.id));
  const removePicked = () => {
    commit(items.current.filter((i) => !picked.includes(i.id)));
    setPicked([]);
  };
  const duplicate = (of: Item[]) => {
    const copies = of.map((i) => ({ ...shifted(i, 24 / view.current.k, 24 / view.current.k), id: uid() }));
    commit([...items.current, ...copies]);
    setPicked(copies.map((c) => c.id));
  };
  const recolor = (c: string) => {
    setColor(c);
    if (chosen.length) commit(items.current.map((i) => (picked.includes(i.id) && i.t !== 'image' ? { ...i, color: c } : i)));
  };

  // Pointer -------------------------------------------------------------------------------------------------
  type Act = { kind: 'pan' | 'draw' | 'shape' | 'erase' | 'move' | 'size' | 'area'; from: Item[]; sx: number; sy: number; x: number; y: number; view: View; fixed?: [number, number]; keep?: string[] };
  const act = useRef<Act | null>(null);
  const down = (e: React.PointerEvent) => {
    if (typing) return; // The click that leaves the text box only finishes it.
    if (e.button === 2) return;
    setPapering(false);
    const r = box.current!.getBoundingClientRect();
    const [sx, sy] = [e.clientX - r.left, e.clientY - r.top];
    const [x, y] = toCanvas(sx, sy);
    const a: Act = { kind: 'pan', from: items.current, sx, sy, x, y, view: view.current };
    const pan = e.button === 1 || space || tool === 'hand';
    box.current!.setPointerCapture(e.pointerId);
    act.current = a;
    if (pan) return;
    const near = 6 / view.current.k;
    if (tool === 'select') {
      const b = around(chosen);
      if (b && Math.hypot(x - b[2] - near, y - b[3] - near) < 12 / view.current.k) return void Object.assign(a, { kind: 'size', fixed: [b[0], b[1]] });
      const hit = items.current.findLast((i) => touches(i, x, y, near));
      const inside = b && x > b[0] - near && x < b[2] + near && y > b[1] - near && y < b[3] + near;
      if (hit || inside) {
        a.kind = 'move';
        if (hit && !picked.includes(hit.id) && !(inside && !e.shiftKey && chosen.length > 1)) setPicked(e.shiftKey ? [...picked, hit.id] : [hit.id]);
        else if (hit && e.shiftKey) setPicked(picked.filter((id) => id !== hit.id));
        return;
      }
      a.kind = 'area';
      a.keep = e.shiftKey ? picked : [];
      return setPicked(a.keep);
    }
    setPicked([]);
    if (tool === 'text') {
      act.current = null;
      box.current!.releasePointerCapture(e.pointerId);
      const s = Math.max(12, width * 4) / Math.min(1, view.current.k);
      // Otherwise the page takes the focus back once this click is over.
      e.preventDefault();
      return setTyping({ id: null, x, y: y - s * 0.65, size: s, color, text: '' });
    }
    if (tool === 'eraser') {
      a.kind = 'erase';
      return move(e);
    }
    if (tool === 'pen' || tool === 'pencil') {
      a.kind = 'draw';
      live.current = { t: 'stroke', id: uid(), tool, color, size: width / view.current.k, pts: [x, y, e.pointerType === 'pen' ? e.pressure : -1] };
      return over();
    }
    a.kind = 'shape';
    live.current = { t: 'shape', id: uid(), kind: tool as any, color, size: width / view.current.k, x, y, x2: x, y2: y };
  };
  const move = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const [sx, sy] = [e.clientX - r.left, e.clientY - r.top];
    pointer.current = [sx, sy];
    const a = act.current;
    if (!a) return;
    const [x, y] = toCanvas(sx, sy);
    if (a.kind === 'pan') return look2({ ...a.view, x: a.view.x - (sx - a.sx) / a.view.k, y: a.view.y - (sy - a.sy) / a.view.k });
    if (a.kind === 'draw' && live.current?.t === 'stroke') {
      const pts = [...live.current.pts];
      // The pointer reports more often than the screen refreshes, and the curve needs every point.
      const all = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
      for (const p of all.length ? all : [e.nativeEvent]) {
        const [px, py] = toCanvas(p.clientX - r.left, p.clientY - r.top);
        if (Math.hypot(px - pts.at(-3)!, py - pts.at(-2)!) * view.current.k > 0.6) pts.push(px, py, e.pointerType === 'pen' ? p.pressure : -1);
      }
      live.current = { ...live.current, pts };
      return over();
    }
    if (a.kind === 'shape' && live.current?.t === 'shape') {
      let [x2, y2] = [x, y];
      if (e.shiftKey) {
        const [dx, dy] = [x - a.x, y - a.y];
        if (live.current.kind === 'rect' || live.current.kind === 'ellipse') {
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          [x2, y2] = [a.x + m * Math.sign(dx || 1), a.y + m * Math.sign(dy || 1)];
        } else {
          const t = (Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI) / 12;
          const n = Math.hypot(dx, dy);
          [x2, y2] = [a.x + n * Math.cos(t), a.y + n * Math.sin(t)];
        }
      }
      live.current = { ...live.current, x2, y2 };
      return over();
    }
    if (a.kind === 'erase') {
      const next = erase(items.current, a.x, a.y, x, y, (width * 1.6 + 4) / view.current.k, uid);
      [a.x, a.y] = [x, y];
      if (next !== items.current) {
        items.current = next;
        draw();
      }
      return;
    }
    if (a.kind === 'area') {
      const b: Box = [Math.min(a.x, x), Math.min(a.y, y), Math.max(a.x, x), Math.max(a.y, y)];
      setArea(b);
      return setPicked([...new Set([...a.keep!, ...items.current.filter((i) => meets(boxOf(i), b)).map((i) => i.id)])]);
    }
    if (a.kind === 'move' && Math.hypot(sx - a.sx, sy - a.sy) > 2) items.current = a.from.map((i) => (picked.includes(i.id) ? shifted(i, x - a.x, y - a.y) : i));
    if (a.kind === 'size') {
      const [ox, oy] = a.fixed!;
      const k = Math.max(0.05, Math.hypot(x - ox, y - oy) / Math.hypot(a.x - ox, a.y - oy));
      items.current = a.from.map((i) => (picked.includes(i.id) ? scaled(i, ox, oy, k) : i));
    }
    draw();
    redraw((n) => n + 1);
  };
  const up = () => {
    const a = act.current;
    act.current = null;
    setArea(null);
    const l = live.current;
    live.current = null;
    over();
    if (!a) return;
    if (l && (l.t !== 'shape' || Math.hypot(l.x2 - l.x, l.y2 - l.y) * view.current.k > 4)) commit([...items.current, l]);
    if (a.kind === 'erase' || a.kind === 'move' || a.kind === 'size') {
      const next = items.current;
      if (next !== a.from) commit(next, a.from);
    }
  };
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('textarea, [data-panel]')) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = view.current;
      if (e.ctrlKey) look2(zoomed(v, e.clientX - r.left, e.clientY - r.top, Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 240)));
      else look2({ ...v, x: v.x + (e.shiftKey ? e.deltaY : e.deltaX) / v.k, y: v.y + (e.shiftKey ? 0 : e.deltaY) / v.k });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // Keys ----------------------------------------------------------------------------------------------------
  useEffect(() => {
    const inField = (e: Event) => !!(e.target as HTMLElement).closest?.('input, textarea');
    const key = (e: KeyboardEvent) => {
      if (inField(e)) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey) {
        const f: Record<string, () => void> = { z: e.shiftKey ? redo : undo, y: redo, d: () => duplicate(chosen), a: () => (setTool('select'), setPicked(items.current.map((i) => i.id))), 0: () => look2(zoomed(view.current, size.current.w / 2, size.current.h / 2, 1 / view.current.k)) };
        if (f[k]) (e.preventDefault(), f[k]());
        return;
      }
      if (k === ' ') return (e.preventDefault(), setSpace(true));
      if (k === 'delete' || k === 'backspace') return removePicked();
      if (k === 'escape') return setPicked([]);
      const t = tools.find((t) => t?.[3].toLowerCase() === k);
      if (t && !e.altKey && !e.metaKey) setTool(t[0]);
    };
    const lift = (e: KeyboardEvent) => e.key === ' ' && setSpace(false);
    const copy = (e: ClipboardEvent) => {
      if (inField(e) || !chosen.length) return;
      e.preventDefault();
      // A private type: other programs are not handed a page of numbers.
      e.clipboardData!.setData('application/x-aura-canvas', JSON.stringify(chosen));
    };
    const paste = (e: ClipboardEvent) => {
      if (inField(e) || !e.clipboardData) return;
      const own = e.clipboardData.getData('application/x-aura-canvas');
      if (own) return duplicate(JSON.parse(own));
      const words = e.clipboardData.getData('text/plain');
      const at = toCanvas(...pointer.current);
      if (words && !e.clipboardData.files.length && !/^https?:\S+$/.test(words.trim())) return commit([...items.current, { t: 'text', id: uid(), x: at[0], y: at[1], size: 20 / view.current.k, color, text: words.slice(0, 20000) }]);
      void gather(e.clipboardData).then((g) => addPics(g.pics, at), report);
    };
    const all = { keydown: key, keyup: lift, copy, paste } as Record<string, any>;
    for (const n in all) addEventListener(n, all[n]);
    return () => {
      for (const n in all) removeEventListener(n, all[n]);
    };
  });

  const exportPng = async () => {
    const b = around(items.current);
    if (!b) return;
    const path = await save({ defaultPath: `${doc.name.replace(/[<>:"/\\|?*]/g, '-')}.png`, filters: [{ name: 'Picture', extensions: ['png', 'jpg', 'webp'] }] });
    if (!path) return;
    await loaded(items.current.flatMap((i) => (i.t === 'image' ? [fileUrl(i.file)] : [])));
    const [w, h] = [b[2] - b[0] + 80, b[3] - b[1] + 80];
    const k = Math.min(2, 8000 / Math.max(w, h));
    const c = document.createElement('canvas');
    [c.width, c.height] = [Math.round(w * k), Math.round(h * k)];
    paint(c.getContext('2d')!, items.current, { x: b[0] - 40, y: b[1] - 40, k }, w * k, h * k, 1, lookRef.current);
    const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no('The picture could not be made.')), 'image/png'));
    await call('picture_export', { file: (await addBlob(blob)).file, path });
  };

  const v = view.current;
  const onScreen = (b: Box) => ({ left: (b[0] - v.x) * v.k, top: (b[1] - v.y) * v.k, width: (b[2] - b[0]) * v.k, height: (b[3] - b[1]) * v.k });
  const frame = around(chosen);
  const marks = tool !== 'hand' && tool !== 'select';
  const cursor = space || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair';
  return (
    <div
      ref={box}
      className="absolute inset-0 touch-none overflow-hidden"
      style={{ cursor }}
      onPointerDown={(e) => !(e.target as HTMLElement).closest('[data-panel], textarea') && down(e)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={(e) => {
        if (tool !== 'select' || (e.target as HTMLElement).closest('[data-panel]')) return;
        const [x, y] = toCanvas(...pointer.current);
        const i = items.current.findLast((i) => i.t === 'text' && touches(i, x, y, 0));
        if (i?.t === 'text') (setPicked([]), setTyping({ ...i }));
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const r = box.current!.getBoundingClientRect();
        const at = toCanvas(e.clientX - r.left, e.clientY - r.top);
        void gather(e.dataTransfer).then((g) => (addPics(g.pics, at), g.page && report('That link is a page. Add it to a mood board to choose one of its pictures.')), report);
      }}
    >
      <canvas ref={base} className="absolute inset-0 size-full" />
      <canvas ref={top} className="pointer-events-none absolute inset-0 size-full" />
      {frame && !typing && (
        <div className="pointer-events-none absolute border-[1.5px] border-accent" style={{ ...onScreen(frame), margin: -6, padding: 6, boxSizing: 'content-box' }}>
          <i className="pointer-events-auto absolute -right-1.75 -bottom-1.75 size-3 cursor-nwse-resize rounded-full border-2 border-accent bg-white" />
        </div>
      )}
      {area && <div className="pointer-events-none absolute border border-accent bg-accent/10" style={onScreen(area)} />}
      {typing && (
        <textarea
          autoFocus
          aria-label="Text"
          spellCheck={false}
          defaultValue={typing.text}
          onFocus={(e) => e.target.select()}
          onInput={(e) => grow(e.currentTarget)}
          ref={(t) => { if (t) grow(t); }}
          onBlur={(e) => finishText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
          className="absolute resize-none overflow-hidden whitespace-pre outline-2 outline-offset-4 outline-accent outline-dashed"
          style={{ left: (typing.x - v.x) * v.k, top: (typing.y - v.y) * v.k, font: font(typing.size * v.k), lineHeight: 1.3, color: typing.color || inkOn(doc.paper), background: 'none' }}
        />
      )}

      <div data-panel role="toolbar" aria-label="Tools" className={`${pill} top-1/2 left-3 -translate-y-1/2 flex-col gap-0.5`}>
        {tools.map((t, i) => {
          if (!t) return <i key={i} className="mx-1.5 my-0.5 h-px bg-line" />;
          const [id, name, I, k] = t;
          return <button key={id} aria-label={name} title={`${name} (${k})`} aria-pressed={tool === id} onClick={() => { setTool(id); if (id !== 'select') setPicked([]); }} className={`grid size-9 place-items-center rounded-xl transition-colors ${tool === id ? 'bg-accent text-(--on-accent)' : 'hover:bg-fill2'}`}><I size={18} weight={tool === id ? 'fill' : 'regular'} /></button>;
        })}
        <button aria-label="Add a picture" title="Add a picture" className="grid size-9 place-items-center rounded-xl hover:bg-fill2" onClick={() => void open({ multiple: true, filters: [{ name: 'Pictures', extensions: IMAGE_TYPES }] }).then((p) => { if (p) void importPaths(p).then((l) => addPics(l)); }).catch(report)}><ImageSquare size={18} /></button>
      </div>

      {(marks || chosen.some((i) => i.t !== 'image')) && (
        <div data-panel className={`${pill} bottom-3 left-1/2 -translate-x-1/2 items-center gap-1.5 !px-3`}>
          {tool !== 'eraser' && COLORS.map((c) => <button key={c} aria-label={c ? `Colour ${c}` : 'Ink that suits the paper'} aria-pressed={color === c} onClick={() => recolor(c)} className={`size-6 rounded-full transition-transform hover:scale-110 ${color === c ? 'shadow-[0_0_0_2px_rgb(var(--tint)),0_0_0_4px_rgb(var(--accent))]' : 'ring-1 ring-line'}`} style={{ background: c || inkOn(doc.paper) }} />)}
          {tool !== 'eraser' && <label title="Any colour" className="relative size-6 overflow-hidden rounded-full" style={{ background: COLORS.includes(color) ? 'conic-gradient(#e5484d,#e8b923,#3fa65c,#3b82d6,#8b5bd6,#e5484d)' : color }}><input type="color" aria-label="Any colour" className="absolute inset-0 size-full opacity-0" value={color || '#888888'} onChange={(e) => recolor(e.target.value)} /></label>}
          <div className="ml-2 flex w-36 items-center gap-2.5"><Slider label="Thickness" min={1} max={40} value={width} onChange={setWidth} /><span className="grid size-7 flex-none place-items-center"><i className="rounded-full bg-ink" style={{ width: Math.min(28, width), height: Math.min(28, width) }} /></span></div>
        </div>
      )}

      <div data-panel className={`${pill} top-2 right-3 gap-0.5`}>
        <button className="icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo}><ArrowUUpLeft size={17} /></button>
        <button className="icon-btn" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo}><ArrowUUpRight size={17} /></button>
        {chosen.length > 0 && <button className="icon-btn" aria-label="Delete selected" title="Delete" onClick={removePicked}><Trash size={17} /></button>}
        <i className="mx-1 my-1.5 w-px bg-line" />
        <button className="icon-btn" aria-label="Paper" title="Paper" aria-expanded={papering} onClick={() => setPapering(!papering)}><Note size={17} /></button>
        <button className="icon-btn" aria-label="Save as a picture" title="Save as a picture" disabled={!items.current.length} onClick={() => void exportPng().catch(report)}><Export size={17} /></button>
        {papering && (
          <div className="rise absolute top-full right-0 mt-2 grid w-72 grid-cols-3 gap-2 rounded-2xl bg-tint p-3 shadow-2xl ring-1 shadow-black/50 ring-line">
            {(Object.keys(papers) as Paper[]).map((p) => <button key={p} aria-pressed={doc.paper === p} onClick={() => change({ ...doc, paper: p })}><Swatch paper={p} on={doc.paper === p} /><span className="block pt-1 text-center text-[0.76rem]">{papers[p].name}</span></button>)}
          </div>
        )}
      </div>

      <div data-panel className={`${pill} right-3 bottom-3 items-center`}>
        <button className="icon-btn sm" aria-label="Zoom out" onClick={() => look2(zoomed(v, size.current.w / 2, size.current.h / 2, 1 / 1.25))}><Minus size={13} /></button>
        <button className="num w-12 text-center" title="Back to 100% (Ctrl+0)" onClick={() => look2(zoomed(v, size.current.w / 2, size.current.h / 2, 1 / v.k))}>{Math.round(v.k * 100)}%</button>
        <button className="icon-btn sm" aria-label="Zoom in" onClick={() => look2(zoomed(v, size.current.w / 2, size.current.h / 2, 1.25))}><Plus size={13} /></button>
        <button className="icon-btn sm" aria-label="Show everything" title="Show everything" onClick={() => look2(fitted(items.current, size.current.w, size.current.h))}><CornersOut size={14} /></button>
      </div>
    </div>
  );
}

function grow(t: HTMLTextAreaElement) {
  t.style.width = t.style.height = '0';
  t.style.width = `${Math.max(40, t.scrollWidth + 4)}px`;
  t.style.height = `${t.scrollHeight}px`;
}

function Swatch({ paper, on }: { paper: Paper; on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => paint(ref.current!.getContext('2d')!, [], { x: 0, y: 0, k: 0.5 }, 76, 48, 2, { paper, url: String, ready: () => {} }), [paper]);
  return <canvas ref={ref} width={152} height={96} className={`h-12 w-full rounded-lg ${on ? 'ring-2 ring-accent' : 'ring-1 ring-line'}`} />;
}
