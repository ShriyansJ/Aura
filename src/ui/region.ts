import { useEffect, useRef } from 'react';
import { call, report } from '../lib/bridge';

export type Rect = [x: number, y: number, w: number, h: number];

/** Tells Windows which parts of this window exist. Everything else passes clicks to what is behind.
 *  `null` means the whole window. */
export function useRegion(rects: Rect[] | null) {
  const key = JSON.stringify(rects);
  const last = useRef('');
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    call('surface_region', { rects: JSON.parse(key) }).catch(report);
  }, [key]);
}

export const grow = (x: number, y: number, w: number, h: number, by: number): Rect => [x - by, y - by, w + by * 2, h + by * 2];
