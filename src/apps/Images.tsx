import { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { ArrowsHorizontal, CopySimple, DownloadSimple, Images as BoardIcon, MagicWand, Trash } from '@phosphor-icons/react';
import { boot, call, fileUrl, report, run } from '../lib/bridge';
import { gather, IMAGE_TYPES, importPaths, type Pic } from '../lib/pics';
import { putRecord, useEvent, useRecords } from '../lib/store';
import { Segmented } from '../ui/controls';
import { Frame, Start } from '../ui/Frame';
import { savePicture } from './Boards';

interface Edit {
  from: Pic;
  to: Pic;
  op: string;
  at: number;
}
const names: Record<string, string> = { cutout: 'Background removed', 'cutout-fine': 'Background removed', upscale2: 'Enlarged 2x', upscale4: 'Enlarged 4x' };
const CHECKS = 'repeating-conic-gradient(rgb(128 128 128 / .35) 0 25%, rgb(128 128 128 / .12) 0 50%) 0 0 / 20px 20px';
const backs = [['checks', CHECKS], ['white', '#ffffff'], ['black', '#000000'], ['accent', 'rgb(var(--accent))']];

/** Both pictures in one frame, with a divider to drag. */
function Compare({ from, to, back }: { from: Pic; to: Pic; back: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0.5);
  const [fit, setFit] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const o = new ResizeObserver(([e]) => {
      const k = Math.min(e.contentRect.width / to.w, e.contentRect.height / to.h);
      setFit({ w: to.w * k, h: to.h * k });
    });
    o.observe(box.current!);
    return () => o.disconnect();
  }, [to]);
  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setX(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };
  return (
    <div ref={box} className="grid size-full min-h-0 place-items-center overflow-hidden">
      <div
        className="relative touch-none overflow-hidden rounded-xl shadow-xl shadow-black/40"
        style={{ width: fit.w, height: fit.h, background: back }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }}
        onPointerMove={(e) => e.buttons && at(e)}
      >
        <img src={fileUrl(to.file)} alt="After" draggable={false} className="absolute inset-0 size-full" style={{ clipPath: `inset(0 0 0 ${x * 100}%)` }} />
        <img src={fileUrl(from.file)} alt="Before" draggable={false} className="absolute inset-0 size-full" style={{ clipPath: `inset(0 ${(1 - x) * 100}% 0 0)` }} />
        <span className="absolute bottom-2.5 left-2.5 rounded-full bg-black/60 px-2.5 py-0.5 text-[0.74rem] text-white" style={{ opacity: x > 0.14 ? 1 : 0 }}>Before</span>
        <span className="absolute right-2.5 bottom-2.5 rounded-full bg-black/60 px-2.5 py-0.5 text-[0.74rem] text-white" style={{ opacity: x < 0.86 ? 1 : 0 }}>After</span>
        <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgb(0_0_0/.6)]" style={{ left: `${x * 100}%` }}>
          <button
            role="slider"
            aria-label="Compare before and after"
            aria-valuenow={Math.round(x * 100)}
            className="absolute top-1/2 left-1/2 grid size-8 -translate-1/2 place-items-center rounded-full bg-white text-black shadow-lg"
            onKeyDown={(e) => { const d = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key]; if (d) setX((v) => Math.max(0, Math.min(1, v + d))); }}
          ><ArrowsHorizontal size={17} weight="bold" /></button>
        </div>
      </div>
    </div>
  );
}

export default function Images() {
  const edits = useRecords<Edit>('edit');
  const boards = useRecords<{ name: string }>('board');
  const [pic, setPic] = useState<Pic | null>(boot.arg?.file ? boot.arg : null);
  const [out, setOut] = useState<Pic | null>(null);
  const [back, setBack] = useState('checks');
  const [working, setWorking] = useState<string | null>(null);
  const [done, setDone] = useState(0);
  const [models, setModels] = useState<{ fine: boolean; mb: number } | null>(null);
  const [fine, setFine] = useState(false);
  const [times, setTimes] = useState<'upscale2' | 'upscale4'>('upscale2');
  const [over, setOver] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const loadModels = () => void call<any>('image_models').then(setModels, report);
  useEffect(loadModels, []);
  useEvent<{ done: number }>('image:progress', useCallback((p) => setDone(p.done), []));
  const begin = (p: Pic) => {
    setPic(p);
    setOut(null);
    setNote(null);
  };
  useEvent<Pic | null>('app:arg', useCallback((a) => a?.file && begin(a), []));
  useEffect(() => {
    const paste = (e: ClipboardEvent) => e.clipboardData && void gather(e.clipboardData).then((g) => (g.pics[0] ? begin(g.pics[0]) : g.page && report('That link is a page. Add it to a mood board to choose one of its pictures.')), report);
    addEventListener('paste', paste);
    return () => removeEventListener('paste', paste);
  }, []);
  const choose = () => void open({ filters: [{ name: 'Pictures', extensions: IMAGE_TYPES }] }).then((p) => p ? importPaths([p]).then((l) => l[0] && begin(l[0])) : undefined).catch(report);

  const go = async (op: string) => {
    if (!pic) return;
    setWorking(op);
    setDone(0);
    setNote(null);
    try {
      const to = await call<Pic>('image_process', { file: pic.file, op });
      setOut(to);
      putRecord('edit', { from: pic, to, op, at: Date.now() });
    } catch (e) {
      if (e !== 'Stopped.') report(e);
    }
    setWorking(null);
  };
  const fetchModel = async () => {
    setWorking('download');
    setDone(0);
    await call('image_model_get').then(() => setFine(true), (e) => e !== 'Stopped.' && report(e));
    loadModels();
    setWorking(null);
  };
  const shown = out ?? pic;
  const recent = [...(edits.rows ?? [])].sort((a, b) => b.at - a.at);
  const progress = (what: string) => (
    <div className="mt-3">
      <div className="mb-1.5 flex justify-between"><span>{what}</span><button className="text-dim underline" onClick={() => run('image_stop')}>Stop</button></div>
      <div role="progressbar" aria-valuenow={Math.round(done * 100)} className="h-1 overflow-hidden rounded-full bg-fill2"><div className={`h-full bg-accent transition-[width] duration-300 ${done ? '' : 'animate-pulse'}`} style={{ width: `${done ? done * 100 : 30}%` }} /></div>
    </div>
  );
  return (
    <Frame title="Image tools">
      <div
        className="flex h-full"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void gather(e.dataTransfer).then((g) => g.pics[0] && begin(g.pics[0]), report); }}
      >
        <div className="relative flex min-w-0 flex-1 flex-col">
          {pic ? (
            <div className="min-h-0 flex-1 px-5 pb-4">
              {out ? <Compare key={out.file} from={pic} to={out} back={backs.find((b) => b[0] === back)![1]} /> : <div className="grid size-full min-h-0 place-items-center"><img src={fileUrl(pic.file)} alt="" draggable={false} className="max-h-full max-w-full rounded-xl object-contain shadow-xl shadow-black/40" style={{ maxHeight: 'calc(100vh - 11rem)' }} /></div>}
            </div>
          ) : (
            <Start icon={<MagicWand size={48} weight="duotone" />} title="Clean up a picture" action={<button className="btn primary" onClick={choose}>Choose a picture</button>}>
              Drop or paste one here to remove its background or make it larger. The work is done on this PC, your original is never changed, and nothing is uploaded.
            </Start>
          )}
          {recent.length > 0 && (
            <div className="flex h-21 flex-none items-center gap-2 overflow-x-auto border-t border-line px-5">
              {recent.map((r) => (
                <div key={r.id} className="group relative flex-none">
                  <button aria-label={names[r.op]} title={names[r.op]} onClick={() => { setPic(r.from); setOut(r.to); }} className={`block size-15 overflow-hidden rounded-lg ${out?.file === r.to.file ? 'ring-2 ring-accent' : ''}`} style={{ background: CHECKS }}><img src={fileUrl(r.to.thumb)} alt="" draggable={false} className="size-full object-cover" /></button>
                  <button aria-label="Remove from the list" className="absolute -top-1.5 -right-1.5 hidden size-5 place-items-center rounded-full bg-tint group-hover:grid" onClick={() => edits.remove(r.id)}><Trash size={11} /></button>
                </div>
              ))}
            </div>
          )}
          {over && <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-2xl bg-tint/80 text-[1.1rem] ring-2 ring-accent ring-inset">Drop to open</div>}
        </div>
        <aside className="flex w-72 flex-none flex-col gap-5 overflow-auto border-l border-line px-5 pb-5">
          {pic && <p className="num text-dim">{pic.w} by {pic.h}{shown!.w !== pic.w && `, now ${shown!.w} by ${shown!.h}`} <button className="float-right underline" onClick={choose}>Open another</button></p>}
          <section>
            <h2 className="mb-1 text-[0.95rem] font-[450]">Remove background</h2>
            <p className="mb-3 text-dim">{fine ? 'Follows hair and thin edges more closely, but can leave gaps in large or blurred subjects.' : 'Keeps the main subject and makes the rest transparent.'}</p>
            {models?.fine ? (
              <div className="mb-3"><Segmented label="Quality" value={fine ? 'fine' : 'quick'} options={[{ id: 'quick', name: 'Standard' }, { id: 'fine', name: 'Detailed' }]} onChange={(v) => setFine(v === 'fine')} /></div>
            ) : (
              models && working !== 'download' && <button className="mb-3 block text-left text-dim underline" disabled={!!working} onClick={() => void fetchModel()}>Get the detailed version ({models.mb} MB from GitHub)</button>
            )}
            {working === 'download' && <div className="mb-3">{progress('Downloading')}</div>}
            <button className="btn primary w-full" disabled={!pic || !!working} onClick={() => void go(fine ? 'cutout-fine' : 'cutout')}>Remove background</button>
            {working?.startsWith('cutout') && <p role="status" className="mt-3">Working</p>}
          </section>
          <section>
            <h2 className="mb-1 text-[0.95rem] font-[450]">Enlarge</h2>
            <p className="mb-3 text-dim">Rebuilds detail instead of stretching pixels. It invents what was not there, so check faces and small text.</p>
            <div className="mb-3"><Segmented label="Size" value={times} options={[{ id: 'upscale2', name: '2x' }, { id: 'upscale4', name: '4x' }]} onChange={setTimes} /></div>
            <button className="btn primary w-full" disabled={!pic || !!working} onClick={() => void go(times)}>Enlarge{pic ? ` to ${pic.w * (times === 'upscale2' ? 2 : 4)} by ${pic.h * (times === 'upscale2' ? 2 : 4)}` : ''}</button>
            {working?.startsWith('upscale') && progress('Enlarging')}
          </section>
          {out && (
            <section className="mt-auto">
              <div className="mb-2 flex items-center gap-2"><span className="mr-auto text-dim">Shown on</span>{backs.map(([id, c]) => <button key={id} aria-label={`Show on ${id}`} aria-pressed={back === id} onClick={() => setBack(id)} className={`size-6 rounded-full ${back === id ? 'shadow-[0_0_0_2px_rgb(var(--tint)),0_0_0_4px_rgb(var(--text))]' : 'ring-1 ring-line'}`} style={{ background: c }} />)}</div>
              <div className="menu !px-0">
                <button onClick={() => savePicture(out.file, 'picture')}><DownloadSimple size={17} /> Save a copy</button>
                <button onClick={() => void call('picture_copy', { file: out.file }).then(() => setNote('Copied'), report)}><CopySimple size={17} /> Copy</button>
                {boards.rows?.map((b) => <button key={b.id} onClick={() => { putRecord('pin', { ...out, board: b.id, note: '', tags: [], order: -Date.now() / 1000 }); setNote(`Added to ${b.name}`); }}><BoardIcon size={17} /> <span className="truncate">Add to {b.name}</span></button>)}
              </div>
              {note && <p role="status" className="pt-1 text-accent">{note}</p>}
            </section>
          )}
        </aside>
      </div>
    </Frame>
  );
}
