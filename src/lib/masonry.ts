export interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Places cards of given proportions in even columns, each in the shortest one so far. `extra` is height below the
 *  picture, for captions. */
export function masonry(items: { w: number; h: number; extra: number }[], width: number, want: number, gap: number): { spots: Spot[]; height: number } {
  const n = Math.max(1, Math.floor((width + gap) / (want + gap)));
  const w = (width - gap * (n - 1)) / n;
  const tall = new Array(n).fill(0);
  const spots = items.map((i) => {
    const c = tall.indexOf(Math.min(...tall));
    // Very long pictures are cropped, or one screenshot would fill a column.
    const h = Math.min(w * 2.4, Math.max(w * 0.4, (w * i.h) / i.w)) + i.extra;
    const s = { x: c * (w + gap), y: tall[c], w, h };
    tall[c] += h + gap;
    return s;
  });
  return { spots, height: Math.max(0, Math.max(...tall) - gap) };
}

/** A position between two neighbours, so moving one card rewrites only that card. */
export function between(a: number | undefined, b: number | undefined) {
  if (a === undefined) return b === undefined ? 0 : b - 1;
  return b === undefined ? a + 1 : (a + b) / 2;
}
