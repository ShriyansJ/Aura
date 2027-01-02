import { useEffect, useRef, useState } from 'react';
import { ArrowSquareOut, Play } from '@phosphor-icons/react';
import { call, fileUrl, report } from '../lib/bridge';
import { games, type Game } from '../lib/store';
import { day, daysBetween, parseDay } from '../lib/time';

/** The last one played comes first, but not while a second click could still land on whatever takes its place. */
const STEADY = 6000;
let movesAt = 0;

/** Installed games, read again each time something that shows them comes into view. Null until the first answer. */
export function useGames(visible = true) {
  const all = games.use();
  const order = useRef<string[]>([]);
  const [, again] = useState(0);
  const wait = movesAt - Date.now();
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => again((n) => n + 1), wait + 20);
    return () => clearTimeout(t);
  }, [all]);
  useEffect(() => {
    if (visible) call<Game[]>('games_list').then(games.set, report);
  }, [visible]);
  if (!all) return all;
  if (wait <= 0) {
    order.current = all.map((g) => g.id);
    return all;
  }
  const at = (g: Game) => (order.current.includes(g.id) ? order.current.indexOf(g.id) : Infinity);
  return [...all].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

const covers = new Map<string, Promise<{ file: string; icon: boolean }>>();
function useCover(id: string) {
  const [c, set] = useState<{ file: string; icon: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    if (!covers.has(id)) covers.set(id, call('game_cover', { id }));
    covers.get(id)!.then((x) => live && set(x), () => covers.delete(id));
    return () => void (live = false);
  }, [id]);
  return c;
}

/** The game's own picture, or its icon on a blurred copy of itself, or just its name. */
export function Cover({ g, name = true }: { g: Game; name?: boolean }) {
  const c = useCover(g.id);
  const src = c && fileUrl(c.file);
  if (src && !c.icon) return <img src={src} alt="" draggable={false} className="size-full animate-[fade_.3s] object-cover" />;
  return (
    <span className={`relative flex size-full flex-col items-center justify-center gap-2 overflow-hidden bg-[#1b1a20] text-white ${name ? 'p-2' : ''}`}>
      {src && <img src={src} alt="" draggable={false} className="absolute inset-0 size-full scale-[2.6] object-cover opacity-45 blur-xl saturate-150" />}
      {src && <img src={src} alt="" draggable={false} className={`relative object-contain drop-shadow-lg ${name ? 'w-[54%]' : 'w-[72%]'}`} />}
      {name && <span className="relative line-clamp-2 text-center text-[0.72rem] leading-tight font-[450]">{g.title}</span>}
    </span>
  );
}

/** "yesterday", "3 days ago", then the date. */
export function when(at: number, now = new Date()) {
  const d = new Date(at * 1000);
  const n = daysBetween(parseDay(day(d)), now);
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n < 7) return `${n} days ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
export const hours = (min: number) => (min < 60 ? `${min} min` : min < 600 ? `${(min / 60).toFixed(1).replace(/\.0$/, '')} h` : `${Math.round(min / 60).toLocaleString()} h`);
/** Where it is from, when it was last played and for how long altogether. */
export const played = (g: Game) => [g.running ? 'Playing now' : g.last ? `Played ${when(g.last)}` : 'Not played yet', g.minutes ? `${hours(g.minutes)}${g.counted ? ' with AURA' : ''}` : ''].filter(Boolean).join(', ');

/** Starting a game takes a while, so the button says it was heard until the game's window opens. */
export function usePlay(g: Game) {
  const [starting, set] = useState(false);
  useEffect(() => {
    if (g.running) set(false);
    if (!starting) return;
    const t = setTimeout(() => set(false), 12_000);
    return () => clearTimeout(t);
  }, [starting, g.running]);
  const play = () => {
    if (starting) return;
    if (!g.running) set(true);
    movesAt = Date.now() + STEADY;
    call('game_play', { id: g.id }).catch((e) => { set(false); report(e); });
  };
  return { starting, play };
}

export function Poster({ g, className = '' }: { g: Game; className?: string }) {
  const { starting, play } = usePlay(g);
  return (
    <button onClick={play} aria-label={`${g.running ? 'Go to' : 'Play'} ${g.title}`} title={`${g.title}\n${played(g)}`} className={`group relative block aspect-[2/3] overflow-hidden rounded-[calc(var(--radius)*.5)] text-left transition-transform duration-200 hover:scale-[1.03] active:scale-[.98] ${g.running ? 'shadow-[0_0_0_2px_#43d17c]' : ''} ${className}`}>
      <Cover g={g} />
      <span className={`absolute inset-0 grid place-items-center bg-black/45 text-white transition-opacity ${starting ? '' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`}>
        {starting ? <span className="rounded-full bg-black/60 px-2.5 py-1 text-[0.72rem] font-[450]">Starting</span> : g.running ? <ArrowSquareOut size={26} weight="bold" /> : <Play size={28} weight="fill" />}
      </span>
      {g.running && !starting && <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[0.66rem] font-[450] text-white group-hover:opacity-0">Playing</span>}
    </button>
  );
}
