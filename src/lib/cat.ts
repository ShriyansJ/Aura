import { emit } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import sheet from '../../shared/companions.json';
import { addLog } from './store';
import { day } from './time';

export type Anim = keyof typeof sheet.animations;
export type Thing = keyof typeof sheet.things;
export type Wear = keyof typeof sheet.wear;
export type Slot = 'food' | 'toy' | 'bed' | 'head' | 'neck' | 'face';

export const slotOf = (id: string): Slot => (sheet.things[id as Thing]?.kind ?? sheet.wear[id as Wear]?.slot) as Slot;
export const nameOf = (id: string): string => (sheet.things[id as Thing] ?? sheet.wear[id as Wear]).name;

/** A meal: a careful sniff, four rounds of eating while the bowl empties, a lick, then washing its face. */
const BITE = 1350;
export const MEAL: { at: number; anim: Anim; level: number | null }[] = [
  { at: 0, anim: 'sniff', level: 0 },
  ...[0, 1, 2, 3].map((level) => ({ at: 1000 + level * BITE, anim: 'eat' as Anim, level })),
  { at: 1000 + 4 * BITE, anim: 'lick', level: 4 },
  { at: 2600 + 4 * BITE, anim: 'groom', level: null },
];
export const MEAL_MS = 5000 + 4 * BITE;

/** Where a meal that began at `began` has got to. 0 means there is none. */
export function useMeal(began: number, done: () => void) {
  const [step, set] = useState(0);
  useEffect(() => {
    set(0);
    if (!began) return;
    const timers = MEAL.map((m, i) => setTimeout(() => set(i), m.at));
    timers.push(setTimeout(done, MEAL_MS));
    return () => timers.forEach(clearTimeout);
  }, [began]);
  return began ? MEAL[step] : null;
}

type Chosen = { food: string; toy: string | null; bed: string | null; head: string | null; neck: string | null; face: string | null };
/** What of the chosen things it really has. A settings file from elsewhere may name more. `have` is null until known. */
export function outfit(c: Chosen, have: string[] | null) {
  const own = <T extends string>(id: string | null, slot: Slot) => (id && slotOf(id) === slot && (!have || have.includes(id)) ? (id as T) : null);
  return {
    wear: (['neck', 'face', 'head'] as const).map((s) => own<Wear>(c[s], s)).filter((x) => x !== null),
    food: own<Thing>(c.food, 'food') ?? ('kibble' as Thing),
    toy: own<Thing>(c.toy, 'toy'),
    bed: own<Thing>(c.bed, 'bed'),
  };
}

/** Fills the bowl, on every display that has the cat. */
export function feed(food: string) {
  void emit('companion:feed');
  addLog('feed', day(), food);
}
