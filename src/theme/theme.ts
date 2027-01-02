import themesJson from '../../shared/themes.json';
import type { Settings } from '../lib/store';

export interface Theme {
  id: string;
  name: string;
  accent: string;
  accent2: string;
  tint: string;
  text: string;
  material: MaterialKind;
  radius: number;
  effect: Effect;
  companion: string;
  wallpaper: string;
}
export type DisplayFace = 'lexend' | 'fraunces' | 'pixel' | 'wide';
export type ClockStyle = 'thin' | 'dots' | 'pixel' | 'serif' | 'day' | 'wide' | 'stack' | 'chrome';
export type Effect = 'none' | 'petals' | 'leaves' | 'rain' | 'snow' | 'stars' | 'fog' | 'dust' | 'fireflies';
export type MaterialKind = 'frosted' | 'clear' | 'dark' | 'light' | 'smoked' | 'acrylic' | 'metallic' | 'soft' | 'solid' | 'champagne' | 'pearl' | 'blush' | 'aurora' | 'neon';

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
const LIT = 'linear-gradient(180deg, rgb(255 255 255 / calc(var(--g-border) * 0.62)), rgb(255 255 255 / calc(var(--g-border) * 0.2)) 45%, rgb(255 255 255 / calc(var(--g-border) * 0.28)))';
const PLAIN = 'linear-gradient(transparent, transparent)';
/** `hue` pulls the theme's tint toward a colour of the material's own. `edge`, `wash` and `glow` are its rim, the light
 *  inside it, and its shadows. */
export interface MaterialDef {
  name: string;
  about: string;
  base: Material;
  /** Lets most of the picture through, with its light parts held back so text stays readable. */
  clear?: boolean;
  hue?: [string, number];
  edge?: string;
  wash?: string;
  glow?: string;
}
export const materials: Record<MaterialKind, MaterialDef> = {
  frosted: { name: 'Glass', about: 'See-through, and out of focus', base: m(0.24, 15, 1.5, 1, 0.5, 0.5), clear: true },
  clear: {
    name: 'Crystal', about: 'Clear, with a bright double rim', base: m(0.52, 9, 1.25, 1, 0.75, 0.4),
    edge: 'linear-gradient(165deg, rgb(255 255 255 / calc(var(--g-border) * 1.05)), rgb(255 255 255 / calc(var(--g-border) * 0.4)) 40%, rgb(255 255 255 / calc(var(--g-border) * 0.8)))',
    wash: 'linear-gradient(170deg, rgb(255 255 255 / 0.1), transparent 34%)', glow: 'inset 0 0 0 4px rgb(255 255 255 / 0.05)',
  },
  dark: { name: 'Midnight', about: 'Almost black, no rim', base: m(0.92, 22, 1.1, 0.7, 0.07, 0.65), hue: ['#08080b', 0.88] },
  metallic: {
    name: 'Metal', about: 'Black with polished edges', base: m(0.9, 14, 0.5, 0.9, 1, 0.75), hue: ['#0b0b0e', 0.88],
    edge: 'conic-gradient(from 300deg, #ffffff, #7c828c 9%, #2a2c32 20%, #aab0ba 32%, #f4f6fa 43%, #6d737d 52%, #26282e 68%, #c9ced6 84%, #ffffff)',
    wash: 'linear-gradient(118deg, rgb(255 255 255 / 0.1), transparent 26%, rgb(255 255 255 / 0.045) 54%, transparent 76%)',
  },
  champagne: {
    name: 'Champagne', about: 'Warm black with gold edges', base: m(0.9, 16, 0.9, 0.9, 1, 0.65), hue: ['#14110a', 0.9],
    edge: 'conic-gradient(from 320deg, #ffdf9e, #7a5f30 14%, #b48a48 30%, #6b5229 46%, #e8bf78 62%, #6b5229 78%, #f3cd8a 92%, #ffdf9e)',
    wash: 'radial-gradient(70% 60% at 30% 0%, rgb(224 178 100 / 0.15), transparent)',
  },
  pearl: {
    name: 'Pearl', about: 'Edges that shift colour', base: m(0.84, 22, 1.2, 0.9, 1, 0.55), hue: ['#101119', 0.84],
    edge: 'conic-gradient(from 210deg, #ff9fce, #b7a2ff 18%, #84c8ff 34%, #8ff0cf 50%, #f4efb4 64%, #ffb7a0 80%, #ff9fce)',
    wash: 'radial-gradient(80% 70% at 0% 100%, rgb(255 150 210 / 0.11), transparent), radial-gradient(80% 70% at 100% 0%, rgb(130 220 240 / 0.12), transparent)',
  },
  blush: {
    name: 'Blush', about: 'Rose all the way through', base: m(0.9, 24, 1.2, 1, 1, 0.55), hue: ['#6c2c48', 0.94],
    edge: 'linear-gradient(180deg, #f7a6c4, #c06a8c 45%, #d98aa8)',
    wash: 'linear-gradient(180deg, rgb(255 150 190 / 0.2), transparent 30%)',
  },
  aurora: {
    name: 'Aurora', about: 'Northern light along the top', base: m(0.88, 26, 1.3, 0.9, 1, 0.65), hue: ['#0c0e1c', 0.9],
    edge: 'linear-gradient(180deg, #7fe3dc, rgb(110 130 220 / 0.5) 38%, rgb(90 90 150 / 0.22))',
    wash: 'radial-gradient(60% 62% at 80% 0%, rgb(38 168 160 / 0.42), transparent), radial-gradient(62% 72% at 22% 0%, rgb(58 104 205 / 0.44), transparent), radial-gradient(70% 60% at 62% 58%, rgb(104 70 190 / 0.24), transparent)',
  },
  neon: {
    name: 'Neon', about: 'A lit border on black', base: m(0.93, 18, 1, 0.8, 1, 0.55), hue: ['#05080c', 0.9],
    edge: 'linear-gradient(150deg, #7df6ff, #2bd0e2 45%, #58e9f6)', glow: 'inset 0 0 14px rgb(60 220 240 / 0.34), inset 0 0 3px rgb(120 240 255 / 0.5)',
  },
  light: { name: 'Light', about: 'Bright, with dark text', base: m(0.66, 26, 1.3, 1.1, 0.85, 0.35), hue: ['#ffffff', 0.86] },
  smoked: { name: 'Smoked', about: 'Muted, low saturation', base: m(0.62, 16, 0.7, 0.66, 0.25, 0.6), hue: ['#000000', 0.15] },
  acrylic: { name: 'Acrylic', about: 'Vivid blur with fine grain', base: m(0.46, 40, 1.9, 1.05, 0.3, 0.45) },
  soft: { name: 'Soft', about: 'No hard edges', base: m(0.44, 48, 1.3, 1.02, 0.08, 0.25) },
  solid: { name: 'Solid', about: 'Opaque and quiet', base: m(1, 0, 1, 1, 0.15, 0.35) },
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
  /** Windows stay dark whatever the panels are made of. */
  frame: string;
  /** Whether the light parts of the picture are held back behind the panels. */
  held: boolean;
}

/** What the engine knows about the picture behind the glass. */
export interface Paper {
  tint: string;
  accent: string;
  accent2: string;
}
type Chosen = Pick<Settings, 'theme' | 'appearance' | 'material'> & { wallpaper?: Settings['wallpaper'] };
export const isLive = (engine?: string) => engine === 'wallpaper-engine' || engine === 'lively';
/** Whether the colours come from a live wallpaper. A look chosen by hand counts until the wallpaper changes. */
export const followsPaper = (s: Chosen) => isLive(s.wallpaper?.engine) && s.appearance.follow && s.appearance.chosenFor !== ((s.wallpaper?.external as any)?.file ?? '');

/** The lightest a picture gets behind glass, and the curve of lightness that brings it there. Dark parts stay as they are. */
export const LIGHTEST = 0.42;
export const hold = (v: number) => v / Math.sqrt(1 + v * v * (1 / LIGHTEST ** 2 - 1));
/** How much of a window is its own colour. The rest is the picture. */
export const FRAME = 0.24;

/** What moves over the wallpaper. A live wallpaper already moves, so the look adds nothing to it unless asked to. */
export function effectOf(chosen: unknown, engine: string, look: Look): Effect {
  return (chosen as Effect | null) ?? (isLive(engine) ? 'none' : look.theme.effect);
}

export function resolve(s: Chosen, paper?: Paper): Look {
  const theme = themeOf(s.theme);
  const kind: MaterialKind = s.material.kind in materials ? s.material.kind : theme.material;
  const def = materials[kind];
  const material = { ...def.base };
  const own = paper && followsPaper(s) ? paper : theme;
  const base = hex(own.tint);
  const tint = def.hue ? mix(base, hex(def.hue[0]), def.hue[1]) : base;
  const light = luminance(tint) > 0.3;
  const held = !!def.clear && !light;
  if (def.clear && light) [material.opacity, material.saturation] = [materials.light.base.opacity, 1.3];
  for (const k of Object.keys(material) as (keyof Material)[]) if (typeof s.material[k] === 'number') material[k] = s.material[k];
  const wanted = own === theme ? hex(theme.text) : mix([255, 255, 255], hex(own.accent), 0.06);
  const text = contrast(wanted, tint) >= 7 ? wanted : mix(light ? [0, 0, 0] : [255, 255, 255], hex(own.accent), 0.08);
  const pick = /^#[0-9a-f]{6}$/i.test(s.appearance.accent ?? '') ? hex(s.appearance.accent) : hex(own.accent);
  const accent = legible(pick, tint, 3.2);
  const frame = light ? tint : mix(base, [0, 0, 0], 0.5);
  return {
    theme,
    kind,
    material,
    tint: toHex(tint),
    text: toHex(text),
    accent: toHex(accent),
    accent2: toHex(legible(hex(own.accent2), tint, 3)),
    onAccent: contrast([255, 255, 255], accent) > contrast([18, 12, 24], accent) ? '#ffffff' : '#120c18',
    light,
    radius: s.appearance.radius ?? theme.radius,
    display: s.appearance.display ?? 'lexend',
    clock: s.appearance.clock ?? (kind === 'metallic' ? 'chrome' : 'dots'),
    frame: toHex(frame),
    held,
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
    '--f-cover': String(FRAME),
    '--g-hold': l.held ? 'url(#hold)' : 'brightness(1)',
    '--radius': `${l.radius}px`,
    '--g-opacity': String(g.opacity),
    '--g-blur': `${g.blur}px`,
    '--g-saturate': String(g.saturation),
    '--g-bright': String(g.brightness),
    '--g-border': String(g.border),
    '--g-shadow': String(g.shadow),
    '--g-edge': materials[l.kind].edge ?? LIT,
    '--g-wash': materials[l.kind].wash ?? PLAIN,
    '--g-glow': materials[l.kind].glow ?? '0 0 #0000',
    '--display': { lexend: '"Lexend Variable"', fraunces: '"Fraunces Variable"', pixel: '"Pixelify Sans"', wide: '"Lexend Variable"' }[l.display],
  };
}
