import { useLayoutEffect, useMemo } from 'react';
import { settings, useSettings } from '../lib/store';
import { cssVars, resolve, type Look } from './theme';

/** The resolved look, also written to the document as CSS variables. */
export function useLook(): Look {
  const s = useSettings();
  const look = useMemo(() => resolve(s), [s.theme, s.appearance, s.material]);
  useLayoutEffect(() => {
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
