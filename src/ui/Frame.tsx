import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, Square, X } from '@phosphor-icons/react';
import { fileUrl, onProblem } from '../lib/bridge';
import { flush, monitors, wallpapers } from '../lib/store';
import { hex } from '../theme/theme';
import { useLook } from '../theme/useLook';

/** How far the picture reaches past the window, so its blurred edge is never seen. */
const SPILL = 60;

/** AURA's ordinary window: glass over the desktop picture, with its own title bar. `bar` sits in the title bar. */
export function Frame({ title, bar, children, beforeClose }: { title?: string; bar?: ReactNode; children: ReactNode; beforeClose?: () => Promise<void> }) {
  const look = useLook();
  const win = getCurrentWindow();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => onProblem(setError), []);
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 7000);
    return () => clearTimeout(t);
  }, [error]);

  // The window paints the wallpaper from where it stands, so it reads as glass over the desktop.
  const all = monitors.use();
  const papers = wallpapers.use();
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useEffect(() => {
    void win.outerPosition().then(setPos);
    const off = win.onMoved((e) => setPos(e.payload));
    return () => void off.then((f) => f());
  }, []);
  const m = all.find((m) => pos.x + 40 >= m.x && pos.x + 40 < m.x + m.w && pos.y + 40 >= m.y && pos.y + 40 < m.y + m.h) ?? all.find((m) => m.primary);
  const file = m && papers[m.id]?.file;
  const back = m && file ? { backgroundImage: `url("${fileUrl(file)}")`, backgroundSize: `${m.w / m.scale}px ${m.h / m.scale}px`, backgroundPosition: `${SPILL - (pos.x - m.x) / m.scale}px ${SPILL - (pos.y - m.y) / m.scale}px` } : undefined;

  // Changes are sent in small batches, so make sure the last one is saved before the window goes.
  useEffect(() => {
    const off = win.onCloseRequested(async () => {
      await beforeClose?.();
      await flush();
    });
    return () => void off.then((f) => f());
  }, [beforeClose]);

  return (
    <div className="relative isolate flex h-full flex-col overflow-hidden bg-tint" style={{ '--tint': hex(look.frame).join(' ') } as CSSProperties}>
      <div className="frame-back absolute -z-10" style={{ ...back, inset: -SPILL }} />
      <div className="frame-tint absolute inset-0 -z-10" />
      <div data-tauri-drag-region className={`z-20 flex h-13 flex-none items-center ${title === undefined ? 'pointer-events-none absolute inset-x-0 top-0' : 'pl-5'}`}>
        {title !== undefined && <h1 className="display pointer-events-none mr-4 flex-none text-[0.98rem]">{title}</h1>}
        {bar}
        <div className={`pointer-events-auto flex flex-none gap-2 pr-3.5 pl-3 ${title === undefined && bar ? '' : 'ml-auto'}`}>
          <button className="icon-btn !bg-fill hover:!bg-fill2" aria-label="Minimise" onClick={() => void win.minimize()}><Minus size={14} weight="bold" /></button>
          <button className="icon-btn !bg-fill hover:!bg-fill2" aria-label="Maximise" onClick={() => void win.toggleMaximize()}><Square size={12} weight="bold" /></button>
          <button className="icon-btn !bg-fill hover:!bg-[#c42b1c] hover:!text-white" aria-label="Close" onClick={() => void win.close()}><X size={14} weight="bold" /></button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">{children}</div>
      {error && <div role="alert" className="rise absolute bottom-5 left-1/2 z-50 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-tint shadow-xl shadow-black/40">{error}<button aria-label="Dismiss" onClick={() => setError(null)}><X /></button></div>}
    </div>
  );
}

/** Explains a tool before it does anything, with the one button that starts it. */
export function Start({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action: ReactNode }) {
  return (
    <div className="mx-auto grid h-full max-w-md content-center justify-items-center gap-3 px-6 pb-10 text-center">
      <div className="text-accent">{icon}</div>
      <h2 className="display text-[1.45rem] leading-tight font-[300]">{title}</h2>
      <div className="text-dim">{children}</div>
      <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>
    </div>
  );
}

/** "Deleted. Undo" for a few seconds. */
export function useUndo() {
  const [u, set] = useState<{ text: string; undo: () => void } | null>(null);
  useEffect(() => {
    if (!u) return;
    const t = setTimeout(() => set(null), 8000);
    return () => clearTimeout(t);
  }, [u]);
  return {
    offer: (text: string, undo: () => void) => set({ text, undo }),
    bar: u && (
      <div role="status" className="rise absolute bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 rounded-full bg-tint py-1.5 pr-1.5 pl-5 shadow-xl ring-1 shadow-black/40 ring-line">
        {u.text}
        <button className="btn primary" onClick={() => { u.undo(); set(null); }}>Undo</button>
      </div>
    ),
  };
}
