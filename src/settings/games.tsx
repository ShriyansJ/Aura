import { useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import { Eye, EyeSlash, Heart, MagnifyingGlass, Play, Trash } from '@phosphor-icons/react';
import { call, report, run } from '../lib/bridge';
import { monitors, patch, useSettings, type Game } from '../lib/store';
import { Toggle } from '../ui/controls';
import { Cover, played, useGames, usePlay } from '../ui/games';
import { AppPicker, Group, Line } from './parts';

function Entry({ g }: { g: Game }) {
  const { starting, play } = usePlay(g);
  const set = (c: { hidden?: boolean; favourite?: boolean }) => run('game_set', { id: g.id, ...c });
  return (
    <div data-game={g.title} className="group flex min-h-16 items-center gap-4 py-2">
      <span className={`h-13 w-9 flex-none overflow-hidden rounded-md ${g.hidden ? 'opacity-55' : ''}`}><Cover g={g} name={false} /></span>
      <div className="min-w-0 flex-1"><div className="truncate">{g.title}</div><div className="truncate text-[0.76rem] text-dim">{g.from === 'Added' ? 'Added by you' : g.from}. {played(g)}.</div></div>
      {!g.hidden && <button className="icon-btn" aria-pressed={g.favourite} aria-label={`Keep ${g.title} first`} title="Keep first" onClick={() => set({ favourite: !g.favourite })}><Heart size={17} weight={g.favourite ? 'fill' : 'regular'} className={g.favourite ? 'text-accent' : ''} /></button>}
      {g.added ? <button className="icon-btn" aria-label={`Remove ${g.title}`} title="Remove from the list" onClick={() => run('game_remove', { id: g.id })}><Trash size={17} /></button> : <button className="icon-btn" aria-label={`${g.hidden ? 'Show' : 'Hide'} ${g.title}`} title={g.hidden ? 'Show' : 'Hide'} onClick={() => set({ hidden: !g.hidden })}>{g.hidden ? <EyeSlash size={17} /> : <Eye size={17} />}</button>}
      <button className="btn min-w-26 justify-center" disabled={starting} onClick={play}><Play size={14} weight="fill" /> {starting ? 'Starting' : g.running ? 'Go to' : 'Play'}</button>
    </div>
  );
}

export function GamesPage() {
  const s = useSettings();
  const all = useGames();
  const primary = monitors.use().find((m) => m.primary);
  const [q, setQ] = useState('');
  const hits = (all ?? []).filter((g) => g.title.toLowerCase().includes(q.trim().toLowerCase()));
  const shown = hits.filter((g) => !g.hidden);
  const out = hits.filter((g) => g.hidden);
  return (
    <>
      <Group>
        <Line name="Games on the desktop" about="A widget with their covers, the last one you played first."><button className="btn" disabled={!primary} onClick={() => void emit('widget:add', { kind: 'games', monitor: primary!.key })}>Add widget</button></Line>
        <Line name="Games in the notch" about="A tab of their own, when you point at it."><Toggle label="Games in the notch" on={s.notch.showGames} onChange={(showGames) => patch({ notch: { showGames } })} /></Line>
      </Group>
      <label className="relative mb-4 block w-64"><MagnifyingGlass className="absolute top-2.25 left-2.5 text-dim" /><input className="field !pl-8" aria-label="Search games" placeholder="Search games" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <Group title="Your games" note="Found in what Steam, Epic, Riot and Roblox keep on this PC, covers included. Nothing is looked up online, and each game starts through its own launcher.">
        {shown.map((g) => <Entry key={g.id} g={g} />)}
        {all && !shown.length && <p className="py-4 text-dim">{q ? 'Nothing matches that search.' : 'No games were found. You can add one below.'}</p>}
      </Group>
      {out.length > 0 && <Group title="Left out" note="Ones you hid, and programs from Steam that are not games.">{out.map((g) => <Entry key={g.id} g={g} />)}</Group>}
      <Group title="Add a game" note="For anything else, such as Minecraft or a game without a launcher."><AppPicker onPick={(target, title) => void call('game_add', { target, title }).catch(report)} /></Group>
    </>
  );
}
