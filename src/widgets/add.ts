import type { Monitor } from '../lib/bridge';
import { arrange, settle } from '../lib/layout';
import { putRecord, type Row } from '../lib/store';
import type { WidgetRow } from '../surfaces/Desktop';
import { widgets } from './registry';

/** Puts a new widget in the free space nearest the middle of a display. */
export function addWidget(kind: string, m: Monitor, rows: Row<WidgetRow>[], cfg: { allowOverlap: boolean; snap: number }, config: Record<string, unknown> = {}) {
  const [W, H] = [m.work[2] / m.scale, m.work[3] / m.scale];
  const taken = arrange(rows.filter((r) => r.monitor === m.key && widgets[r.kind]), W, H, cfg.allowOverlap);
  const [w, h] = widgets[kind].size;
  putRecord('widget', { kind, monitor: m.key, ...settle({ x: (W - w) / 2, y: (H - h) / 2, w, h }, taken, W, H, cfg.snap), rw: W, rh: H, config });
}
