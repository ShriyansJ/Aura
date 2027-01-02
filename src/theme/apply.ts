import { patch, settings } from '../lib/store';
import { isLive, type Theme } from './theme';

export function applyTheme(t: Theme, keepWallpaper = false) {
  // A theme is a complete look, so leftover overrides from the last one are cleared.
  const w = settings.get().wallpaper;
  patch({
    theme: t.id,
    appearance: { accent: null, radius: null, display: null, clock: null, chosenFor: isLive(w.engine) ? ((w.external as any)?.file ?? '') : null },
    material: { kind: null, opacity: null, blur: null, saturation: null, brightness: null, border: null, shadow: null },
    companion: { character: null },
    dock: { opacity: null, blur: null },
    desktop: { effect: null },
    ...(!keepWallpaper && { wallpaper: { id: null } }),
  });
}
