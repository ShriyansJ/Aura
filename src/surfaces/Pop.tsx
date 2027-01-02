import { useEffect, type ReactNode } from 'react';
import { useMonitor } from '../lib/store';
import { Glass } from '../theme/Glass';

export interface Opened {
  /** The middle of what it belongs to, along the dock. */
  at: number;
  edge: string;
  /** From the screen edge to just past the dock. */
  offset: number;
  close: () => void;
}
export const upright = (edge: string) => edge === 'left' || edge === 'right';

/** A panel that opens beside the dock, of the same glass, kept on the screen. With `grows`, `h` is the most it may take. */
export function Pop({ name, at, edge, offset, close, w, h, grows, className = '', children }: Opened & { name: string; w: number; h: number; grows?: boolean; className?: string; children: ReactNode }) {
  const m = useMonitor();
  useEffect(() => {
    const k = (v: KeyboardEvent) => v.key === 'Escape' && close();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  const side = upright(edge);
  const from = side ? Math.max(8, Math.min(innerHeight - h - 8, at - h / 2)) : Math.max(8, Math.min(innerWidth - w - 8, at - w / 2));
  // The dock's window lies along one edge of the work area, and the glass needs its place on the whole display.
  const gap = { left: m.work[0] - m.x, top: m.work[1] - m.y, right: m.x + m.w - m.work[0] - m.work[2], bottom: m.y + m.h - m.work[1] - m.work[3] };
  const out = (k: keyof typeof gap, v: number) => ({ [k]: gap[k] / m.scale + v });
  const along = side ? 'top' : 'left';
  return (
    <section aria-label={name} className="absolute" style={{ [along]: from, [edge]: offset, width: w, ...(grows ? { maxHeight: h } : { height: h }) }} onPointerDown={(v) => v.stopPropagation()}>
      <Glass at={{ ...out(along, from), ...out(edge as 'left', offset) }} w={w} h={h} className={`rise flex ${grows ? '' : 'size-full'} ${className}`} style={grows ? { maxHeight: h } : undefined}>{children}</Glass>
    </section>
  );
}
