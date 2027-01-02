import { GameController } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import type { Game } from '../lib/store';
import { Cover, played, Poster, useGames, usePlay } from '../ui/games';
import { Empty, Head } from './parts';
import type { WidgetProps } from './registry';

function Row({ g }: { g: Game }) {
  const { starting, play } = usePlay(g);
  return (
    <li>
      <button onClick={play} aria-label={`${g.running ? 'Go to' : 'Play'} ${g.title}`} className="flex w-full items-center gap-3 rounded-xl p-1.5 text-left hover:bg-fill">
        <span className={`size-9 flex-none overflow-hidden rounded-lg ${g.running ? 'shadow-[0_0_0_2px_#43d17c]' : ''}`}><Cover g={g} name={false} /></span>
        <span className="min-w-0 flex-1"><span className="block truncate">{g.title}</span><span className="block truncate text-[0.72rem] text-dim">{starting ? 'Starting' : played(g)}</span></span>
      </button>
    </li>
  );
}

export function Games({ config, w, h, visible }: WidgetProps) {
  const all = useGames(visible)?.filter((g) => !g.hidden);
  if (!all) return null;
  if (!all.length)
    return (
      <Empty>
        <GameController size={28} weight="duotone" className="text-accent" />
        <p>No games from Steam, Epic or Riot were found on this PC.</p>
        <button className="btn" onClick={() => run('settings_open', { page: 'games' })}>Add a game</button>
      </Empty>
    );
  // A low widget is one row that scrolls sideways.
  if (h < 190 && config.style !== 'list')
    return (
      <div className="flex h-full gap-2.5 overflow-x-auto overflow-y-hidden p-3.5 [scrollbar-width:none]" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
        {all.map((g) => <Poster key={g.id} g={g} className="h-full flex-none" />)}
      </div>
    );
  return (
    <div className="flex h-full flex-col px-4 pt-3">
      <Head icon={GameController} title="Games"><span className="num">{all.length}</span></Head>
      {config.style === 'list' ? (
        <ul className="-mx-1.5 min-h-0 flex-1 overflow-auto pt-1 pb-2">{all.map((g) => <Row key={g.id} g={g} />)}</ul>
      ) : (
        // The inner space lets a game that is running keep its ring.
        <div className="-mx-1 min-h-0 flex-1 overflow-auto p-1 pt-2 pb-4 [scrollbar-width:none]">
          <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${Math.max(2, Math.round((w - 32) / 98))}, minmax(0, 1fr))` }}>
            {all.map((g) => <Poster key={g.id} g={g} />)}
          </div>
        </div>
      )}
    </div>
  );
}
