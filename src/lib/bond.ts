import { call, on, report } from './bridge';
import { remote } from './store';

/** What one day together came to. */
export interface BondDay {
  day: string;
  minutes: number;
  sessions: number;
  meals: number;
  pets: number;
}

/** Hearts for a day. Each way of earning them has a limit, so a normal day counts for more than a marathon. */
export const hearts = (d: BondDay) => 20 + Math.min(60, Math.floor((d.minutes / 60) * 10)) + Math.min(40, d.sessions * 10) + Math.min(15, d.meals * 5) + Math.min(5, d.pets);
export const total = (days: BondDay[]) => days.reduce((a, d) => a + hearts(d), 0);

/** In the order they are given. What is at 0 is there from the start. */
export const UNLOCKS: { id: string; at: number }[] = [
  ['kibble', 0], ['bell', 0], ['milk', 30], ['yarn', 80], ['bow', 150], ['salmon', 250], ['cushion', 380], ['scarf', 540], ['mouse', 740], ['glasses', 980], ['prawns', 1260], ['flowers', 1600], ['beanie', 2000], ['phones', 2500], ['basket', 3100], ['cake', 3800], ['wizard', 4600], ['crown', 5500],
].map(([id, at]) => ({ id: id as string, at: at as number }));

export const unlocked = (points: number) => UNLOCKS.filter((u) => points >= u.at).map((u) => u.id);
/** The next thing to come, and how far along it is. */
export function upNext(points: number) {
  const i = UNLOCKS.findIndex((u) => points < u.at);
  if (i < 0) return null;
  const from = UNLOCKS[i - 1].at;
  return { ...UNLOCKS[i], left: UNLOCKS[i].at - points, part: (points - from) / (UNLOCKS[i].at - from) };
}

const load = () => call<BondDay[]>('bond_days');
/** Every day together, or `null` until it is known. */
export const bond = remote<BondDay[] | null>(null, () => {
  on<string>('log:changed', () => load().then(bond.set, report));
  return load();
});
