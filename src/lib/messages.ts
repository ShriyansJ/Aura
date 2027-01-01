import type { Note } from './store';

/** One row per conversation, newest first. */
export function conversations(all: Note[]) {
  const by = new Map<string, { latest: Note; ids: number[]; unread: number }>();
  for (const n of all) {
    if (!n.message) continue;
    const key = `${n.app}\n${n.title}`;
    const c = by.get(key);
    if (c) c.ids.push(n.id);
    else by.set(key, { latest: n, ids: [n.id], unread: 0 });
    if (!n.read) by.get(key)!.unread++;
  }
  return [...by.values()].map((c) => ({ ...c, latest: { ...c.latest, read: !c.unread } }));
}
