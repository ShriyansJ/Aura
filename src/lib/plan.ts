import { addDays, day, parseDay } from './time';
import type { Pic } from './pics';
import type { Row } from './store';

/** Something in the week. Older ones have only a day, a text and a colour. */
export interface Plan {
  day: string;
  text: string;
  color: number;
  kind?: 'event' | 'task' | 'reminder';
  /** Local times, HH:MM. */
  start?: string;
  end?: string;
  done?: boolean;
  note?: string;
  pic?: Pic;
  /** Minutes before `start` to remind, or null. */
  remind?: number | null;
  /** When Rust shows the reminder, and the one it has already shown. */
  remindAt?: number | null;
  shown?: number | null;
}
export const COLORS = ['rgb(var(--accent))', 'rgb(var(--accent2))', '#5b9dff', '#43c59e', '#f2c14e', '#ef6f6c'];
export const CATEGORIES = ['Personal', 'Social', 'Work', 'Health', 'Study', 'Important'];

export const inOrder = (a: Plan, b: Plan) => (a.start ?? '').localeCompare(b.start ?? '') || Number(!!a.done) - Number(!!b.done);
export function at(d: string, time: string) {
  const [h, m] = time.split(':').map(Number);
  const x = parseDay(d);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate(), h, m);
}
/** Fills in when to remind. Without a time of day, nine in the morning. */
export function timed<T extends Plan>(p: T): T & Plan {
  const on = p.remind !== null && p.remind !== undefined;
  return { ...p, remindAt: on ? at(p.day, p.start ?? '09:00').getTime() - p.remind! * 60_000 : null };
}
export const moved = <T extends Plan>(p: T, to: string): T => timed({ ...p, day: to });

/** A reminder for a moment rather than a day. */
export function reminderAt(text: string, when: Date): Plan {
  const pad = (n: number) => String(n).padStart(2, '0');
  return timed({ day: day(when), text, color: 0, kind: 'reminder', start: `${pad(when.getHours())}:${pad(when.getMinutes())}`, remind: 0 });
}
/** Reads a time from the end of a line: "tea in 5 min", "call at 18:30", "bins tomorrow 7:15". */
export function readTime(line: string, now: Date): { text: string; when: Date } | null {
  let m = line.match(/^(.*?)\s*\bin (\d{1,3})\s*(m|min|mins|minutes?|h|hours?)$/i);
  if (m) return { text: m[1].trim(), when: new Date(Math.ceil((now.getTime() + Number(m[2]) * (/^h/i.test(m[3]) ? 3600e3 : 60e3)) / 60e3) * 60e3) };
  m = line.match(/^(.*?)\s*(\btomorrow\b)?\s*(?:\bat )?\s*\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[3]);
  if (m[5] && h <= 12) h = (h % 12) + (/pm/i.test(m[5]) ? 12 : 0);
  const d = m[2] ? addDays(now, 1) : now;
  const when = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, Number(m[4]));
  return { text: m[1].trim(), when: when > now ? when : new Date(addDays(when, 1).setHours(h, Number(m[4]))) };
}
export const upcoming = (rows: Row<Plan>[], now: number) => rows.filter((r) => r.remindAt && r.shown !== r.remindAt && !r.done && r.remindAt > now - 6e4).sort((a, b) => a.remindAt! - b.remindAt!);
