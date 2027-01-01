import { getStroke } from 'perfect-freehand';

/** Everything on a canvas, in canvas units. Items are never changed in place, so a list of them is also a complete
 *  undo step, and drawn outlines can be remembered per item. */
export interface Stroke {
  t: 'stroke';
  id: string;
  tool: 'pen' | 'pencil';
  /** Empty means ink that suits the paper. */
  color: string;
  size: number;
  /** x, y, pressure, repeated. Pressure is -1 for a mouse. */
  pts: number[];
}
export interface Shape {
  t: 'shape';
  id: string;
  kind: 'line' | 'arrow' | 'rect' | 'ellipse';
  color: string;
  size: number;
  x: number;
  y: number;
  x2: number;
  y2: number;
}
export interface Words {
  t: 'text';
  id: string;
  color: string;
  size: number;
  x: number;
  y: number;
  text: string;
}
export interface Placed {
  t: 'image';
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  file: string;
}
export type Item = Stroke | Shape | Words | Placed;
export type Box = [x1: number, y1: number, x2: number, y2: number];

export const papers = {
  white: { name: 'White', back: '#fcfbf8', line: '', dark: false },
  dark: { name: 'Dark', back: '#1c1b22', line: '', dark: true },
  blueprint: { name: 'Blueprint', back: '#1b4a82', line: '#ffffff', dark: true },
  grid: { name: 'Grid', back: '#fcfbf8', line: '#7d9cc4', dark: false },
  dotted: { name: 'Dotted', back: '#fcfbf8', line: '#8a8796', dark: false },
  lined: { name: 'Lined', back: '#fdf9ee', line: '#7fa3cf', dark: false },
} as const;
export type Paper = keyof typeof papers;
export const inkOn = (p: Paper) => (papers[p].dark ? '#f4f1ea' : '#23212b');

const LINE = 1.3;
export const font = (size: number) => `350 ${size}px "Lexend Variable", "Segoe UI", sans-serif`;
let ruler: CanvasRenderingContext2D | null = null;
function textBox(i: Words): Box {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = font(i.size);
  const lines = i.text.split('\n');
  return [i.x, i.y, i.x + Math.max(...lines.map((l) => ruler!.measureText(l).width), i.size * 0.4), i.y + lines.length * i.size * LINE];
}

const boxes = new WeakMap<Item, Box>();
export function boxOf(i: Item): Box {
  let b = boxes.get(i);
  if (!b) {
    if (i.t === 'stroke') {
      b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = 0; k < i.pts.length; k += 3) b = [Math.min(b[0], i.pts[k]), Math.min(b[1], i.pts[k + 1]), Math.max(b[2], i.pts[k]), Math.max(b[3], i.pts[k + 1])];
    } else if (i.t === 'shape') b = [Math.min(i.x, i.x2), Math.min(i.y, i.y2), Math.max(i.x, i.x2), Math.max(i.y, i.y2)];
    else if (i.t === 'image') b = [i.x, i.y, i.x + i.w, i.y + i.h];
    else b = textBox(i);
    if (i.t === 'stroke' || i.t === 'shape') b = [b[0] - i.size / 2, b[1] - i.size / 2, b[2] + i.size / 2, b[3] + i.size / 2];
    boxes.set(i, b);
  }
  return b;
}
export const around = (items: Item[]): Box | null => (items.length ? items.map(boxOf).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]) : null);
export const meets = (a: Box, b: Box) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Whether a point touches what is drawn, not just its box. */
export function touches(i: Item, x: number, y: number, r: number): boolean {
  const b = boxOf(i);
  if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) return false;
  if (i.t === 'image' || i.t === 'text') return true;
  const d = r + i.size / 2;
  if (i.t === 'stroke') {
    if (i.pts.length === 3) return Math.hypot(x - i.pts[0], y - i.pts[1]) <= d;
    for (let k = 3; k < i.pts.length; k += 3) if (toSegment(x, y, i.pts[k - 3], i.pts[k - 2], i.pts[k], i.pts[k + 1]) <= d) return true;
    return false;
  }
  if (i.kind === 'line' || i.kind === 'arrow') return toSegment(x, y, i.x, i.y, i.x2, i.y2) <= d;
  if (i.kind === 'rect') return Math.min(Math.abs(x - i.x), Math.abs(x - i.x2)) <= d || Math.min(Math.abs(y - i.y), Math.abs(y - i.y2)) <= d;
  const [rx, ry] = [Math.abs(i.x2 - i.x) / 2 || 1, Math.abs(i.y2 - i.y) / 2 || 1];
  const k = Math.hypot((x - (i.x + i.x2) / 2) / rx, (y - (i.y + i.y2) / 2) / ry);
  return Math.abs(k - 1) * Math.min(rx, ry) <= d;
}

/** Rubs out along a line. Strokes lose only the part that was touched; anything else goes whole. Returns the same
 *  list when nothing was hit. */
export function erase(items: Item[], ax: number, ay: number, bx: number, by: number, r: number, id: () => string): Item[] {
  const path: Box = [Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r];
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(1, r * 0.7)));
  let hit = false;
  const out = items.flatMap<Item>((i) => {
    if (!meets(boxOf(i), path)) return [i];
    if (i.t !== 'stroke') {
      for (let s = 0; s <= steps; s++)
        if (touches(i, ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps, r)) {
          hit = true;
          return [];
        }
      return [i];
    }
    // Long straight pieces have few points, so add some before cutting.
    const fine: number[] = [];
    for (let k = 0; k < i.pts.length; k += 3) {
      if (k) {
        const [x, y, p, x2, y2] = [i.pts[k - 3], i.pts[k - 2], i.pts[k - 1], i.pts[k], i.pts[k + 1]];
        const n = Math.floor(Math.hypot(x2 - x, y2 - y) / Math.max(2, r / 2));
        for (let j = 1; j <= n; j++) fine.push(x + ((x2 - x) * j) / (n + 1), y + ((y2 - y) * j) / (n + 1), p);
      }
      fine.push(i.pts[k], i.pts[k + 1], i.pts[k + 2]);
    }
    const reach = r + i.size / 2;
    const parts: number[][] = [[]];
    let cut = false;
    for (let k = 0; k < fine.length; k += 3) {
      if (toSegment(fine[k], fine[k + 1], ax, ay, bx, by) <= reach) {
        cut = true;
        if (parts.at(-1)!.length) parts.push([]);
      } else parts.at(-1)!.push(fine[k], fine[k + 1], fine[k + 2]);
    }
    if (!cut) return [i];
    hit = true;
    return parts.filter((p) => p.length > 3).map((pts) => ({ ...i, id: id(), pts }));
  });
  return hit ? out : items;
}

export const shifted = (i: Item, dx: number, dy: number): Item =>
  i.t === 'stroke' ? { ...i, pts: i.pts.map((v, k) => (k % 3 === 0 ? v + dx : k % 3 === 1 ? v + dy : v)) } : i.t === 'shape' ? { ...i, x: i.x + dx, y: i.y + dy, x2: i.x2 + dx, y2: i.y2 + dy } : { ...i, x: i.x + dx, y: i.y + dy };
/** Resizes evenly about a fixed point. */
export function scaled(i: Item, ox: number, oy: number, k: number): Item {
  const X = (v: number) => ox + (v - ox) * k;
  const Y = (v: number) => oy + (v - oy) * k;
  if (i.t === 'stroke') return { ...i, size: i.size * k, pts: i.pts.map((v, n) => (n % 3 === 0 ? X(v) : n % 3 === 1 ? Y(v) : v)) };
  if (i.t === 'shape') return { ...i, size: i.size * k, x: X(i.x), y: Y(i.y), x2: X(i.x2), y2: Y(i.y2) };
  if (i.t === 'text') return { ...i, size: i.size * k, x: X(i.x), y: Y(i.y) };
  return { ...i, x: X(i.x), y: Y(i.y), w: i.w * k, h: i.h * k };
}

// Drawing --------------------------------------------------------------------------------------------------

const outlines = new WeakMap<Item, Path2D>();
function outline(i: Stroke, live: boolean): Path2D {
  const old = outlines.get(i);
  if (old) return old;
  const mouse = i.pts[2] < 0;
  const pts: number[][] = [];
  for (let k = 0; k < i.pts.length; k += 3) pts.push(mouse ? [i.pts[k], i.pts[k + 1]] : [i.pts[k], i.pts[k + 1], i.pts[k + 2]]);
  const pencil = i.tool === 'pencil';
  const edge = getStroke(pts, { size: i.size, thinning: pencil ? 0.25 : mouse ? 0.45 : 0.65, smoothing: 0.6, streamline: pencil ? 0.3 : 0.45, simulatePressure: mouse, last: !live });
  const p = new Path2D();
  edge.forEach(([x, y], n) => {
    const [nx, ny] = edge[(n + 1) % edge.length];
    n ? p.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2) : p.moveTo((x + nx) / 2, (y + ny) / 2);
  });
  p.closePath();
  if (!live) outlines.set(i, p);
  return p;
}

const grains = new Map<string, CanvasPattern>();
/** Pencil marks skip over the tooth of the paper. */
function grain(ctx: CanvasRenderingContext2D, color: string) {
  let g = grains.get(color);
  if (!g) {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const x = c.getContext('2d')!;
    x.fillStyle = color;
    let seed = 7;
    for (let n = 0; n < 96 * 96; n++) {
      seed = (seed * 16807) % 2147483647;
      x.globalAlpha = 0.28 + (seed / 2147483647) * 0.72;
      x.fillRect(n % 96, Math.floor(n / 96), 1, 1);
    }
    g = ctx.createPattern(c, 'repeat')!;
    g.setTransform(new DOMMatrix().scale(0.75));
    grains.set(color, g);
  }
  return g;
}

const images = new Map<string, HTMLImageElement>();
/** `ready` runs once a picture that was not loaded yet can be drawn. */
function picture(src: string, ready: () => void) {
  let i = images.get(src);
  if (!i) {
    i = new Image();
    // Without this, saving the canvas as a picture is refused.
    i.crossOrigin = 'anonymous';
    i.src = src;
    images.set(src, i);
  }
  if (!i.complete) i.addEventListener('load', ready, { once: true });
  return i.complete && i.naturalWidth ? i : null;
}
export const loaded = (srcs: string[]) => Promise.all(srcs.map((s) => (picture(s, () => {}), images.get(s)!.decode().catch(() => {}))));

export interface Look {
  paper: Paper;
  url: (file: string) => string;
  ready: () => void;
}
export function drawItem(ctx: CanvasRenderingContext2D, i: Item, l: Look, live = false) {
  if (i.t === 'image') {
    const p = picture(l.url(i.file), l.ready);
    if (p) ctx.drawImage(p, i.x, i.y, i.w, i.h);
    else {
      ctx.fillStyle = 'rgb(128 128 128 / .2)';
      ctx.fillRect(i.x, i.y, i.w, i.h);
    }
    return;
  }
  const color = i.color || inkOn(l.paper);
  if (i.t === 'stroke') {
    ctx.fillStyle = i.tool === 'pencil' ? grain(ctx, color) : color;
    return ctx.fill(outline(i, live));
  }
  if (i.t === 'text') {
    ctx.fillStyle = color;
    ctx.font = font(i.size);
    ctx.textBaseline = 'middle';
    i.text.split('\n').forEach((line, n) => ctx.fillText(line, i.x, i.y + (n + 0.5) * i.size * LINE));
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = i.size;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (i.kind === 'rect') ctx.roundRect(Math.min(i.x, i.x2), Math.min(i.y, i.y2), Math.abs(i.x2 - i.x), Math.abs(i.y2 - i.y), i.size);
  else if (i.kind === 'ellipse') ctx.ellipse((i.x + i.x2) / 2, (i.y + i.y2) / 2, Math.abs(i.x2 - i.x) / 2, Math.abs(i.y2 - i.y) / 2, 0, 0, Math.PI * 2);
  else {
    ctx.moveTo(i.x, i.y);
    ctx.lineTo(i.x2, i.y2);
    if (i.kind === 'arrow') {
      const a = Math.atan2(i.y2 - i.y, i.x2 - i.x);
      const n = Math.min(Math.hypot(i.x2 - i.x, i.y2 - i.y) * 0.5, 10 + i.size * 3);
      for (const s of [-1, 1]) {
        ctx.moveTo(i.x2, i.y2);
        ctx.lineTo(i.x2 - n * Math.cos(a + s * 0.5), i.y2 - n * Math.sin(a + s * 0.5));
      }
    }
  }
  ctx.stroke();
}

export interface View {
  x: number;
  y: number;
  k: number;
}
/** Paints paper and items. `v` is the canvas point at the top left corner and the zoom. */
export function paint(ctx: CanvasRenderingContext2D, items: Item[], v: View, w: number, h: number, dpr: number, l: Look) {
  const p = papers[l.paper];
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.back;
  ctx.fillRect(0, 0, w, h);
  if (p.line) {
    let step = 32;
    while (step * v.k < 13) step *= 5; // Zoomed out, only the larger squares remain.
    const s = step * v.k;
    const [ox, oy] = [-v.x * v.k, -v.y * v.k];
    const first = (o: number) => ((o % s) + s) % s;
    ctx.fillStyle = p.line;
    if (l.paper === 'dotted') {
      const r = Math.max(0.8, Math.min(2.4, 1.3 * v.k));
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      for (let x = first(ox); x < w + r; x += s) for (let y = first(oy); y < h + r; y += s) (ctx.moveTo(x + r, y), ctx.arc(x, y, r, 0, 7));
      ctx.fill();
    } else {
      const bold = (at: number, o: number) => l.paper !== 'lined' && Math.round((at - o) / s) % 5 === 0;
      const weak = l.paper === 'lined' ? 0.5 : l.paper === 'blueprint' ? 0.13 : 0.26;
      for (let y = first(oy); y < h; y += s) (ctx.globalAlpha = bold(y, oy) ? weak * 2 : weak), ctx.fillRect(0, Math.round(y), w, 1);
      if (l.paper !== 'lined') for (let x = first(ox); x < w; x += s) (ctx.globalAlpha = bold(x, ox) ? weak * 2 : weak), ctx.fillRect(Math.round(x), 0, 1, h);
    }
    ctx.globalAlpha = 1;
  }
  place(ctx, v, dpr);
  const seen: Box = [v.x, v.y, v.x + w / v.k, v.y + h / v.k];
  for (const i of items) if (meets(boxOf(i), seen)) drawItem(ctx, i, l);
}
export const place = (ctx: CanvasRenderingContext2D, v: View, dpr: number) => ctx.setTransform(v.k * dpr, 0, 0, v.k * dpr, -v.x * v.k * dpr, -v.y * v.k * dpr);

/** A view that shows everything. */
export function fitted(items: Item[], w: number, h: number, pad = 40): View {
  const b = around(items);
  if (!b) return { x: -w / 2, y: -h / 2, k: 1 };
  const k = Math.min(2, Math.max(0.05, Math.min((w - pad * 2) / (b[2] - b[0] || 1), (h - pad * 2) / (b[3] - b[1] || 1))));
  return { k, x: (b[0] + b[2]) / 2 - w / k / 2, y: (b[1] + b[3]) / 2 - h / k / 2 };
}
/** Zooms about a point on the screen. */
export function zoomed(v: View, sx: number, sy: number, f: number): View {
  const k = Math.max(0.05, Math.min(12, v.k * f));
  return { k, x: v.x + sx / v.k - sx / k, y: v.y + sy / v.k - sy / k };
}
/** Shorter numbers, so a page of drawing stays small on disk. */
export const tidy = (items: Item[]) => JSON.stringify(items, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
