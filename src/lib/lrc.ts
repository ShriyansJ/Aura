export interface Line {
  /** Milliseconds from the start of the track. */
  at: number;
  text: string;
}

/** Reads LRC. A line may carry several times, and `[offset:n]` shifts everything earlier by n ms. */
export function parseLrc(lrc: string): Line[] {
  const offset = Number(lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] ?? 0);
  const out: Line[] = [];
  for (const row of lrc.split(/\r?\n/)) {
    const head = row.match(/^\s*((?:\[\d+:\d+(?:[.:]\d+)?\]\s*)+)/);
    if (!head) continue;
    // Word-level times are dropped, only whole lines are shown.
    const text = row.slice(head[0].length).replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    for (const [, m, s, f = ''] of head[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) {
      out.push({ at: Math.max(0, Number(m) * 60000 + Number(s) * 1000 + Number(`0.${f || 0}`) * 1000 - offset), text });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Index of the line being sung at `ms`, or -1 before the first. */
export function lineAt(lines: Line[], ms: number) {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].at <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
