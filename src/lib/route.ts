/** Where the cat can stand, and how it gets from one place to another. All in physical pixels; `x` is its middle, `y` its feet. */
export interface Place {
  x: number;
  y: number;
}
export interface Ground {
  /** The bottom of the screen. */
  floor: number;
  /** The top of the dock, when there is one to stand on. */
  dock: { from: number; to: number; y: number } | null;
}
export interface Leg extends Place {
  /** A jump rather than a walk. */
  hop: boolean;
}

interface Bar {
  enabled: boolean;
  autoHide: boolean;
  hideMaximised: boolean;
  edge: string;
  iconSize: number;
  padding: number;
  margin: number;
}
/** Whether there is a dock to stand on. `covered` means a maximised program has sent it away. */
export const dockStands = (d: Bar, covered: boolean) => d.enabled && !d.autoHide && d.edge === 'bottom' && !(d.hideMaximised && covered);
/** How far its top is from the bottom of the screen, in CSS pixels. `perch` in the engine is the same. */
export const dockHeight = (d: Bar) => d.iconSize + d.padding * 2 + d.margin - 2;

export const groundAt = (g: Ground, x: number) => (g.dock && x > g.dock.from && x < g.dock.to ? g.dock.y : g.floor);

/** Walks along the floor and the dock, and hops where one meets the other. `room` is how far from an edge it jumps. */
export function route(a: Place, b: Place, g: Ground, room: number): Leg[] {
  const legs: Leg[] = [];
  let p = a;
  const go = (x: number, y: number, hop: boolean) => {
    if (Math.abs(x - p.x) <= 1 && Math.abs(y - p.y) <= 1) return;
    legs.push({ x, y, hop });
    p = { x, y };
  };
  const dir = b.x < a.x ? -1 : 1;
  /** The one of two places that comes first, or last, on the way. */
  const first = (m: number, n: number) => (dir > 0 ? Math.min(m, n) : Math.max(m, n));
  const last = (m: number, n: number) => (dir > 0 ? Math.max(m, n) : Math.min(m, n));
  if (Math.abs(a.y - groundAt(g, a.x)) > 3) {
    const x = first(a.x + dir * room, b.x);
    go(x, groundAt(g, x), true);
  }
  const edges = g.dock ? [g.dock.from, g.dock.to].sort((m, n) => (m - n) * dir) : [];
  for (const e of edges) {
    if ((e - p.x) * dir < 0 || (b.x - e) * dir <= 0) continue;
    go(last(e - dir * room, p.x), p.y, false);
    const x = first(e + dir * room, b.x);
    go(x, groundAt(g, x), true);
  }
  go(b.x, p.y, false);
  if (Math.abs(b.y - p.y) > 3) go(b.x, b.y, true);
  return legs;
}

/** Where it stands to eat: on the side it comes from, unless that is off the screen or off the edge of the dock. */
export function beside(bowl: { left: number; y: number }, from: number, g: Ground, size: number, min: number, max: number) {
  // The bowl is drawn 2 to 17 cells in front of its middle.
  const left = { x: bowl.left - 2 * size, flip: false };
  const right = { x: bowl.left + 17 * size, flip: true };
  const order = from <= bowl.left + 7.5 * size ? [left, right] : [right, left];
  const on = order.filter((s) => s.x >= min && s.x <= max);
  return on.find((s) => groundAt(g, s.x) === bowl.y) ?? on[0] ?? order[0];
}
