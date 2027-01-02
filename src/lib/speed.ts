import type { Settings } from './store';

/** What AURA used over a few seconds, as Rust measured it. */
export interface Cost {
  core: number;
  pc: number;
  graphics: number | null;
  memory: number;
  processes: number;
}
export interface Machine {
  processor: string;
  cores: number;
  memory: number;
  hz: number;
}
export interface Advice {
  id: string;
  text: string;
  why: string;
  patch: Record<string, any>;
}

/** What would suit this PC better, from what was measured. `still` is the same with the desktop effects stopped. */
export function advise(s: Settings, now: Cost, still: Cost | null, pc: Machine): Advice[] {
  const out: Advice[] = [];
  const say = (id: string, text: string, why: string, patch: Record<string, any>) => out.push({ id, text, why, patch });
  // What the effects alone take. Below a third of a core the two readings are too close to tell apart.
  const effects = still ? now.core - still.core : 0;
  const share = effects / pc.cores;
  const graphics = still && now.graphics !== null && still.graphics !== null ? now.graphics - still.graphics : 0;
  const small = pc.cores <= 4 || pc.memory < 9e9;
  const { effectsFps: fps, pauseWhenCovered } = s.performance;
  if (!pauseWhenCovered) say('covered', 'Pause what you cannot see', 'Widgets and effects keep drawing behind your windows at the moment.', { performance: { pauseWhenCovered: true } });
  if (!s.gaming.auto) say('games', 'Step aside during games', 'AURA keeps its dock and cat running over games at the moment.', { gaming: { auto: true } });
  if (still) {
    if (share > 1.5 || graphics > 8 || (small && fps > 20)) {
      if (fps > 20) say('calmer', 'Draw effects 20 times a second', `They use ${round(Math.max(0, effects))}% of a processor core here, and this lowers it. They still look smooth.`, { performance: { effectsFps: 20 } });
      if (s.desktop.effectsDensity > 0.35) say('fewer', 'Show fewer particles', 'Less to draw in every frame.', { desktop: { effectsDensity: 0.35 } });
    } else if (!small && pc.cores >= 8 && fps < 60 && share < 0.8 && graphics < 4) say('smoother', 'Draw effects 60 times a second', `They use ${round(Math.max(0, effects))}% of one of ${pc.cores} processor threads. This about doubles that, which this PC has room for. Only worth it if you like them smoother.`, { performance: { effectsFps: 60 } });
  }
  return out;
}
export const round = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));

/** The same settings as they are now, for undoing `patch`. */
export function undoOf(s: any, patch: any): any {
  return Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v && typeof v === 'object' ? undoOf(s[k], v) : s[k]]));
}
