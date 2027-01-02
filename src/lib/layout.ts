/** Widget placement. Pure functions, so they can be tested without a screen. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Saved extends Box {
  /** Size of the area the position was saved against. */
  rw: number;
  rh: number;
}
export const GAP = 10;

export const clampBox = (b: Box, W: number, H: number): Box => {
  const w = Math.min(b.w, W);
  const h = Math.min(b.h, H);
  return { w, h, x: Math.max(0, Math.min(b.x, W - w)), y: Math.max(0, Math.min(b.y, H - h)) };
};
export const overlaps = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Carries a saved position to a different resolution by keeping its distance to the nearest edges. */
export function adapt(s: Saved, W: number, H: number): Box {
  const axis = (p: number, size: number, was: number, now: number) => {
    if (!was || was === now) return p;
    const centre = p + size / 2;
    if (centre < was * 0.38) return p;
    if (centre > was * 0.62) return now - (was - p);
    return (centre / was) * now - size / 2;
  };
  return clampBox({ w: s.w, h: s.h, x: axis(s.x, s.w, s.rw, W), y: axis(s.y, s.h, s.rh, H) }, W, H);
}

/** `b` made taller, when nothing sits in the space below it. */
export function stretch(b: Box, h: number, others: Box[], H: number): Box | null {
  const more = { ...b, y: b.y + b.h, h: h - b.h };
  return b.y + h <= H && !others.some((o) => overlaps(more, o)) ? { ...b, h } : null;
}

/** Nearest free position to `b`, or `b` itself when the area is full. */
export function settle(b: Box, others: Box[], W: number, H: number, snap = 1): Box {
  const grid = (v: number) => Math.round(v / snap) * snap;
  const start = clampBox({ ...b, x: grid(b.x), y: grid(b.y) }, W, H);
  const free = (c: Box) => !others.some((o) => overlaps(c, o));
  if (free(start)) return start;
  // The best spot touches an edge of some obstacle or of the area, so only those need checking.
  const xs = new Set([start.x, 0, W - b.w]);
  const ys = new Set([start.y, 0, H - b.h]);
  for (const o of others) {
    xs.add(o.x - b.w - GAP).add(o.x + o.w + GAP).add(o.x);
    ys.add(o.y - b.h - GAP).add(o.y + o.h + GAP).add(o.y);
  }
  let best = start;
  let cost = Infinity;
  for (const x of xs)
    for (const y of ys) {
      const c = { ...start, x, y };
      const d = (x - start.x) ** 2 + (y - start.y) ** 2;
      if (d < cost && x >= 0 && y >= 0 && x + b.w <= W && y + b.h <= H && free(c)) {
        cost = d;
        best = c;
      }
    }
  return best;
}

/** Resolves a whole layout in order, so a smaller screen never leaves widgets stacked by accident. */
export function arrange(saved: Saved[], W: number, H: number, allowOverlap: boolean): Box[] {
  const out: Box[] = [];
  for (const s of saved) {
    const b = adapt(s, W, H);
    out.push(allowOverlap || (s.rw === W && s.rh === H) ? b : settle(b, out, W, H));
  }
  return out;
}
