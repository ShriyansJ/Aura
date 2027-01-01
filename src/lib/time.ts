import { useEffect, useState } from 'react';

const pad = (n: number) => String(n).padStart(2, '0');
/** Local calendar day as YYYY-MM-DD. */
export const day = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const startOfWeek = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
/** Whole calendar days from `a` to `b`, unaffected by clock changes. */
export const daysBetween = (a: Date, b: Date) =>
  Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
export const parseDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export function clock(d: Date, hour24: boolean) {
  const h = d.getHours();
  return { h: hour24 ? pad(h) : String(h % 12 || 12), m: pad(d.getMinutes()), s: pad(d.getSeconds()), suffix: hour24 ? '' : h < 12 ? 'AM' : 'PM' };
}
/** 93000 to "1:33". */
export function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** 1500 to "1.5 KB", counted in thousands as drive makers do. */
export function bytes(n: number) {
  if (n < 1000) return `${n} B`;
  const i = Math.min(4, Math.floor(Math.log10(n) / 3));
  const v = n / 1000 ** i;
  return `${v.toFixed(v < 10 ? 1 : 0)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
}

/** Re-renders exactly on each second or minute boundary. */
export function useNow(every: 'second' | 'minute', active = true) {
  const [now, set] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    const step = every === 'second' ? 1000 : 60000;
    let t = 0;
    const tick = () => {
      set(new Date());
      t = window.setTimeout(tick, step - (Date.now() % step) + 4);
    };
    tick();
    return () => clearTimeout(t);
  }, [every, active]);
  return now;
}

/** 0 new, 0.5 full. Accurate to a few hours, which is what a phase display needs. */
export function moonPhase(d: Date) {
  const synodic = 29.530588853;
  const age = ((d.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % synodic;
  return ((age + synodic) % synodic) / synodic;
}
export const moonLight = (phase: number) => (1 - Math.cos(phase * 2 * Math.PI)) / 2;
export function moonName(p: number) {
  const names = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
  // The four principal phases are moments, so give them about a day either side.
  const near = Math.round(p * 4) / 4;
  if (Math.abs(p - near) < 0.034) return names[(near * 8) % 8];
  return names[(Math.floor(p * 4) * 2 + 1) % 8];
}
/** Date of the next time the moon reaches `target`. */
export const nextPhase = (from: Date, target: number) =>
  new Date(from.getTime() + (((target - moonPhase(from) + 1) % 1) || 1) * 29.530588853 * 864e5);

/** Time since a recording began, each second. */
export function useRunning(since: number) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since ? Date.now() - since : 0;
}
