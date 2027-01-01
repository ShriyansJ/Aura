import { useEffect, useState, type CSSProperties, type HTMLAttributes } from 'react';
import { boot, fileUrl } from '../lib/bridge';
import { useMonitor, wallpapers } from '../lib/store';

/** Where the panel sits on its monitor in CSS pixels. Each axis is pinned by one edge or its centre, so a
 *  panel that grows from that point keeps its backdrop aligned without any script. */
export interface Anchor {
  left?: number;
  cx?: number;
  right?: number;
  top?: number;
  cy?: number;
  bottom?: number;
}

interface Props extends HTMLAttributes<HTMLDivElement> {
  at: Anchor;
  /** Largest size the panel reaches. Bounds the filtered area. */
  w: number;
  h: number;
  flat?: boolean;
}

const PAD = 60; // Blur needs real pixels beyond the edge or the rim goes pale.

export function Glass({ at, w, h, flat, className = '', children, ...rest }: Props) {
  const m = useMonitor();
  const file = wallpapers.use()[boot.monitor?.id ?? m?.id]?.file;
  const [layers, setLayers] = useState<string[]>([]);
  useEffect(() => {
    if (!file) return;
    setLayers((l) => (l.at(-1) === file ? l : [...l.slice(-1), file]));
    const t = setTimeout(() => setLayers([file]), 900);
    return () => clearTimeout(t);
  }, [file]);

  const mw = m.w / m.scale;
  const mh = m.h / m.scale;
  const W = w + PAD * 2;
  const H = h + PAD * 2;
  const box: CSSProperties = { width: W, height: H };
  let x: number;
  let y: number;
  if (at.cx !== undefined) {
    x = at.cx - W / 2;
    box.left = '50%';
    box.marginLeft = -W / 2;
  } else if (at.right !== undefined) {
    x = mw - at.right - w - PAD;
    box.right = -PAD;
  } else {
    x = (at.left ?? 0) - PAD;
    box.left = -PAD;
  }
  if (at.cy !== undefined) {
    y = at.cy - H / 2;
    box.top = '50%';
    box.marginTop = -H / 2;
  } else if (at.bottom !== undefined) {
    y = mh - at.bottom - h - PAD;
    box.bottom = -PAD;
  } else {
    y = (at.top ?? 0) - PAD;
    box.top = -PAD;
  }
  return (
    <div className={`glass ${flat ? 'glass-flat' : ''} ${className}`} {...rest}>
      <div className="glass-back" aria-hidden>
        {layers.map((f) => (
          <div key={f} className="glass-img" style={{ ...box, backgroundImage: `url("${fileUrl(f)}")`, backgroundSize: `${mw}px ${mh}px`, backgroundPosition: `${-x}px ${-y}px` }} />
        ))}
      </div>
      {children}
    </div>
  );
}
