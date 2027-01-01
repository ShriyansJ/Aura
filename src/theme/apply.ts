import { patch } from '../lib/store';
import type { Theme } from './theme';

export function applyTheme(t: Theme, keepWallpaper = false) {
  // A theme is a complete look, so leftover overrides from the last one are cleared.
  patch({
    theme: t.id,
    appearance: { accent: null, radius: null, display: null, clock: null },
    material: { kind: null, opacity: null, blur: null, saturation: null, brightness: null, border: null, shadow: null },
    companion: { character: null },
    dock: { opacity: null, blur: null },
    desktop: { effect: null },
    ...(!keepWallpaper && { wallpaper: { id: null } }),
  });
}
