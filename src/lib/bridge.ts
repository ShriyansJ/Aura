import { convertFileSrc, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface Monitor {
  key: string;
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Work area in physical pixels: x, y, width, height. */
  work: [number, number, number, number];
  scale: number;
  primary: boolean;
}

interface Boot {
  surface: 'desktop' | 'fx' | 'dock' | 'notch' | 'companion' | 'meal' | 'toasts' | 'settings' | 'app';
  monitor?: Monitor;
  page?: string | null;
  app?: string;
  /** What the window was opened for, such as a board to show. */
  arg?: any;
}

declare global {
  interface Window {
    __AURA__: Boot;
  }
}

export const boot: Boot = window.__AURA__ ?? { surface: 'settings' };

const problems = new Set<(m: string) => void>();
/** Subscribes to failures the user should hear about. */
export function onProblem(f: (m: string) => void) {
  problems.add(f);
  return () => void problems.delete(f);
}
export const report = (e: unknown) => {
  console.error(e);
  problems.forEach((f) => f(String(e)));
};

export const call = <T = void>(cmd: string, args?: Record<string, unknown>) => tauriInvoke<T>(cmd, args);
/** Fire and forget, with failures sent to `onProblem`. */
export const run = (cmd: string, args?: Record<string, unknown>) => void call(cmd, args).catch(report);

export function on<T>(event: string, f: (v: T) => void) {
  const off = listen<T>(event, (e) => f(e.payload));
  return () => void off.then((u) => u());
}

export const fileUrl = (path: string) => convertFileSrc(path);
void on<string>('problem', report);
