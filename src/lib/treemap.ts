export interface Cell<T> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Squarified treemap: areas in proportion to `size`, as close to squares as they will go. Largest first. */
export function treemap<T extends { size: number }>(items: T[], W: number, H: number): Cell<T>[] {
  const list = items.filter((i) => i.size > 0).sort((a, b) => b.size - a.size);
  const total = list.reduce((a, i) => a + i.size, 0);
  const out: Cell<T>[] = [];
  if (!total || W <= 0 || H <= 0) return out;
  const scale = (W * H) / total;
  let [x, y, w, h] = [0, 0, W, H];
  /** The least square cell if these areas share one side. */
  const worst = (row: number[], side: number) => {
    const sum = row.reduce((a, b) => a + b, 0);
    return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
  };
  for (let i = 0; i < list.length; ) {
    const side = Math.min(w, h);
    const row = [list[i].size * scale];
    while (i + row.length < list.length) {
      const next = [...row, list[i + row.length].size * scale];
      if (worst(next, side) > worst(row, side)) break;
      row.push(next[next.length - 1]);
    }
    const thick = side ? row.reduce((a, b) => a + b, 0) / side : 0;
    let at = 0;
    for (const a of row) {
      const long = thick ? a / thick : 0;
      out.push(w >= h ? { item: list[i], x, y: y + at, w: thick, h: long } : { item: list[i], x: x + at, y, w: long, h: thick });
      at += long;
      i++;
    }
    if (w >= h) (x += thick), (w -= thick);
    else (y += thick), (h -= thick);
  }
  return out;
}
