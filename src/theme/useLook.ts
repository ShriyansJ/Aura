import { useLayoutEffect, useMemo } from 'react';
import { boot } from '../lib/bridge';
import { monitors, settings, useSettings, wallpapers } from '../lib/store';
import { cssVars, hold, resolve, type Look, type Paper } from './theme';

/** The curve as a filter the style sheet can name. Each point is scaled by what its lightness asks for, so colours keep
 *  their hue instead of turning grey. */
function addHold() {
  if (document.getElementById('hold')) return;
  const gain = Array.from({ length: 33 }, (_, i) => (i ? hold(i / 32) / (i / 32) : 1).toFixed(4)).join(' ');
  const light = '0.2126 0.7152 0.0722 0 0 '.repeat(3);
  document.body.insertAdjacentHTML('beforeend', `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="hold" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
    <feColorMatrix values="${light}0 0 0 1 0"/>
    <feComponentTransfer result="gain">${['R', 'G', 'B'].map((c) => `<feFunc${c} type="table" tableValues="${gain}"/>`).join('')}</feComponentTransfer>
    <feBlend mode="multiply" in="SourceGraphic" in2="gain"/></filter></svg>`);
}

/** The picture behind this window's display, or behind the main one. */
export function usePaper(): Paper | undefined {
  const all = wallpapers.use();
  const main = monitors.use().find((m) => m.primary)?.id;
  return (all[boot.monitor?.id ?? main ?? ''] ?? Object.values(all)[0])?.colours;
}

/** The resolved look, also written to the document as CSS variables. */
export function useLook(): Look {
  const s = useSettings();
  const paper = usePaper();
  const look = useMemo(() => resolve(s, paper), [s.theme, s.appearance, s.material, s.wallpaper.engine, s.wallpaper.external, JSON.stringify(paper)]);
  useLayoutEffect(() => {
    addHold();
    const root = document.documentElement;
    for (const [k, v] of Object.entries(cssVars(look))) root.style.setProperty(k, v);
    root.dataset.material = look.kind;
    root.dataset.tone = look.light ? 'light' : 'dark';
    root.dataset.display = look.display;
    root.dataset.still = String(settings.get().general.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches);
    root.style.fontSize = `${16 * s.appearance.scale}px`;
  }, [look, s.general.reducedMotion, s.appearance.scale]);
  return look;
}
