import themesJson from '../../shared/themes.json';
import type { Settings } from '../lib/store';

export interface Theme {
  id: string;
  name: string;
  accent: string;
  accent2: string;
  tint: string;
  text: string;
  tone: 'dark' | 'light';
  material: MaterialKind;
  radius: number;
  display: DisplayFace;
  clock: ClockStyle;
  dock: 'capsule' | 'slab' | 'split';
  notch: 'drop' | 'capsule' | 'bar';
  effect: Effect;
  companion: string;
  wallpaper: string;
}
export type DisplayFace = 'lexend' | 'fraunces' | 'pixel' | 'wide';
export type ClockStyle = 'thin' | 'dots' | 'pixel' | 'serif' | 'day' | 'wide' | 'stack';
export type Effect = 'none' | 'petals' | 'leaves' | 'rain' | 'snow' | 'stars' | 'fog' | 'dust' | 'fireflies';
export type MaterialKind = 'frosted' | 'clear' | 'dark' | 'light' | 'smoked' | 'acrylic' | 'metallic' | 'soft' | 'solid';

export const themes = themesJson as Theme[];
export const themeOf = (id: string) => themes.find((t) => t.id === id) ?? themes[6];

export interface Material {
  opacity: number;
  blur: number;
  saturation: number;
  brightness: number;
  border: number;
  shadow: number;
}
const m = (opacity: number, blur: number, saturation: number, brightness: number, border: number, shadow: number): Material => ({ opacity, blur, saturation, brightness, border, shadow });
/** `shift` moves the theme tint toward black or white before it is laid over the blurred wallpaper. */
export const materials: Record<MaterialKind, { name: string; about: string; base: Material; shift: [number, number] }> = {
  frosted: { name: 'Frosted glass', about: 'Heavy blur, medium tint', base: m(0.52, 24, 1.35, 1, 0.5, 0.5), shift: [0, 0] },
  clear: { name: 'Clear glass', about: 'The scene shows through', base: m(0.52, 9, 1.25, 1, 0.75, 0.4), shift: [0, 0] },
  dark: { name: 'Dark glass', about: 'Deep and high contrast', base: m(0.72, 22, 1.2, 0.8, 0.35, 0.65), shift: [0, 0.6] },
  light: { name: 'Light glass', about: 'Bright, with dark text', base: m(0.66, 26, 1.3, 1.1, 0.85, 0.35), shift: [1, 0.86] },
  smoked: { name: 'Smoked glass', about: 'Muted, low saturation', base: m(0.62, 16, 0.7, 0.66, 0.25, 0.6), shift: [0, 0.3] },
  acrylic: { name: 'Acrylic', about: 'Vivid blur with fine grain', base: m(0.46, 40, 1.9, 1.05, 0.3, 0.45), shift: [0, 0] },
  metallic: { name: 'Metallic', about: 'Brushed sheen', base: m(0.8, 12, 0.5, 0.95, 0.9, 0.7), shift: [0, 0] },
  soft: { name: 'Soft translucent', about: 'No hard edges', base: m(0.44, 48, 1.3, 1.02, 0.08, 0.25), shift: [0, 0] },
  solid: { name: 'Solid minimal', about: 'Opaque and quiet', base: m(1, 0, 1, 1, 0.15, 0.35), shift: [0, 0] },
};

type Rgb = [number, number, number];
export const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const toHex = (c: Rgb) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Rgb;
export const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => p - q);
  return (y + 0.05) / (x + 0.05);
};
/** Moves a colour toward black or white until it reads against `on`. */
function legible(c: Rgb, on: Rgb, need: number): Rgb {
  const to: Rgb = luminance(on) > 0.3 ? [0, 0, 0] : [255, 255, 255];
  for (let t = 0; t <= 1; t += 0.05) if (contrast(mix(c, to, t), on) >= need) return mix(c, to, t);
  return to;
}

export interface Look {
  theme: Theme;
  kind: MaterialKind;
  material: Material;
  tint: string;
  text: string;
  accent: string;
  accent2: string;
  onAccent: string;
  light: boolean;
  radius: number;
  display: DisplayFace;
  clock: ClockStyle;
}

export function resolve(s: Pick<Settings, 'theme' | 'appearance' | 'material'>): Look {
  const theme = themeOf(s.theme);
  const kind: MaterialKind = s.material.kind in materials ? s.material.kind : theme.material;
  const def = materials[kind];
  const material = { ...def.base };
  for (const k of Object.keys(material) as (keyof Material)[]) if (typeof s.material[k] === 'number') material[k] = s.material[k];
  // A dark tint under "light" glass (or the reverse) is pushed most of the way; otherwise only as far as needed.
  const base = hex(theme.tint);
  const [white, amount] = def.shift;
  const flips = white ? theme.tone === 'dark' : amount > 0 && theme.tone === 'light';
  const tint = mix(base, white ? [255, 255, 255] : [0, 0, 0], flips ? 0.86 : white ? 0.3 : amount * 0.5);
  const light = luminance(tint) > 0.3;
  const wanted = hex(theme.text);
  const text = contrast(wanted, tint) >= 7 ? wanted : mix(light ? [0, 0, 0] : [255, 255, 255], hex(theme.accent), 0.08);
  const pick = /^#[0-9a-f]{6}$/i.test(s.appearance.accent ?? '') ? hex(s.appearance.accent) : hex(theme.accent);
  const accent = legible(pick, tint, 3.2);
  return {
    theme,
    kind,
    material,
    tint: toHex(tint),
    text: toHex(text),
    accent: toHex(accent),
    accent2: toHex(legible(hex(theme.accent2), tint, 3)),
    onAccent: contrast([255, 255, 255], accent) > contrast([18, 12, 24], accent) ? '#ffffff' : '#120c18',
    light,
    radius: s.appearance.radius ?? theme.radius,
    display: s.appearance.display ?? theme.display,
    clock: s.appearance.clock ?? theme.clock,
  };
}

export function cssVars(l: Look): Record<string, string> {
  const rgb = (h: string) => hex(h).join(' ');
  const { material: g } = l;
  return {
    '--tint': rgb(l.tint),
    '--text': rgb(l.text),
    '--accent': rgb(l.accent),
    '--accent2': rgb(l.accent2),
    '--on-accent': l.onAccent,
    '--radius': `${l.radius}px`,
    '--g-opacity': String(g.opacity),
    '--g-blur': `${g.blur}px`,
    '--g-saturate': String(g.saturation),
    '--g-bright': String(g.brightness),
    '--g-border': String(g.border),
    '--g-shadow': String(g.shadow),
    '--display': { lexend: '"Lexend Variable"', fraunces: '"Fraunces Variable"', pixel: '"Pixelify Sans"', wide: '"Lexend Variable"' }[l.display],
  };
}
