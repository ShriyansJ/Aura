import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowClockwise, Play, SpotifyLogo } from '@phosphor-icons/react';
import { call, run } from '../lib/bridge';
import { media, spotify, spotifyDo } from '../lib/store';
import { duration } from '../lib/time';
import { Segmented } from '../ui/controls';
import { Empty, Head } from './parts';
import type { WidgetProps } from './registry';

interface Playlist {
  uri: string;
  name: string;
  owner: string;
  total: number;
  art: string | null;
}
interface Song {
  uri: string;
  title: string;
  by: string;
  art: string | null;
  ms: number;
}
type Queue = { now: Song | null; next: Song[] };

/** What Spotify last said, or why it could not. Errors show in the widget, where the button that caused them is. */
function useAsked<T>(cmd: string) {
  const [v, set] = useState<{ data?: T; error?: string; busy: boolean }>({ busy: false });
  const turn = useRef(0);
  const ask = useCallback(() => {
    const t = ++turn.current;
    set((v) => ({ ...v, busy: true }));
    call<T>(cmd).then((data) => t === turn.current && set({ data, busy: false }), (e) => t === turn.current && set((v) => ({ ...v, error: String(e), busy: false })));
  }, [cmd]);
  return [v, ask] as const;
}

const Cover = ({ src }: { src: string | null }) => <div className="size-10 flex-none overflow-hidden rounded-md bg-fill2">{src && <img src={src} alt="" loading="lazy" draggable={false} className="size-full object-cover" />}</div>;

function Lists({ visible }: { visible: boolean }) {
  const [v, ask] = useAsked<Playlist[]>('spotify_playlists');
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const had = !!v.data;
  useEffect(() => { if (visible && !had) ask(); }, [visible, had, ask]);
  const play = (p: Playlist) => {
    setStarting(p.uri);
    setError(undefined);
    call('spotify_play', { uri: p.uri }).catch((e) => setError(String(e))).finally(() => setStarting(null));
  };
  const trouble = error ?? v.error;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto">
        {!v.data ? <Empty><p>{v.error ?? 'Getting your playlists'}</p>{v.error && <button className="btn" onClick={ask}>Try again</button>}</Empty> : !v.data.length ? <Empty><p>No playlists yet</p></Empty> : v.data.map((p) => (
          <button key={p.uri} disabled={!!starting} onClick={() => play(p)} aria-label={`Play ${p.name}`} className="group flex w-full min-w-0 items-center gap-3 rounded-lg p-1.5 text-left hover:bg-fill">
            <Cover src={p.art} />
            <span className="min-w-0 flex-1"><span className="block truncate">{p.name}</span><span className="block truncate text-[0.72rem] text-dim">{starting === p.uri ? 'Starting' : `${p.total} ${p.total === 1 ? 'song' : 'songs'}${p.owner && `, ${p.owner}`}`}</span></span>
            <Play size={16} weight="fill" className="mr-1 flex-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
          </button>
        ))}
      </div>
      {v.data && (trouble ? <p role="alert" className="flex-none text-[0.74rem] text-dim">{trouble}</p> : null)}
    </>
  );
}

function Next({ visible }: { visible: boolean }) {
  const t = media.use();
  const [v, ask] = useAsked<Queue>('spotify_queue');
  const song = `${t?.title}|${t?.artist}|${t?.shuffle}`;
  useEffect(() => {
    if (!visible) return;
    // Spotify's own list lags a moment behind a change of track.
    const soon = setTimeout(ask, v.data ? 1200 : 0);
    // Music on a phone says nothing to this PC, so that is asked about.
    const now_and_then = setInterval(ask, 60_000);
    return () => { clearTimeout(soon); clearInterval(now_and_then); };
  }, [visible, song, ask]);
  const q = v.data;
  if (!q) return <Empty><p>{v.error ?? 'Getting what is next'}</p>{v.error && <button className="btn" onClick={ask}>Try again</button>}</Empty>;
  if (!q.now && !q.next.length) return <Empty><p>Nothing is queued</p><p className="text-[0.76rem]">Play something in Spotify, or choose a playlist.</p></Empty>;
  const row = (s: Song, i: number, on = false) => (
    <li key={`${i}${s.uri}`} className="flex min-w-0 items-center gap-3 p-1.5">
      <Cover src={s.art} />
      <span className="min-w-0 flex-1"><span className={`block truncate ${on ? 'text-accent' : ''}`}>{s.title}</span><span className="block truncate text-[0.72rem] text-dim">{s.by}</span></span>
      <span className="num flex-none text-[0.72rem] text-dim">{duration(s.ms)}</span>
    </li>
  );
  return <ol className="min-h-0 flex-1 overflow-auto">{q.now && row(q.now, -1, true)}{q.next.map((s, i) => row(s, i))}</ol>;
}

export function Spotify({ config, setConfig, visible }: WidgetProps) {
  const c = spotify.use();
  const tab = config.tab === 'next' ? 'next' : 'lists';
  const [turn, again] = useState(0);
  if (c.status !== 'ready')
    return (
      <div className="flex h-full flex-col p-3.5">
        <Head icon={SpotifyLogo} title="Spotify" />
        <Empty>
          <p>{c.error ?? (c.status === 'waiting' ? 'Approve it in your browser' : c.status === 'sign-in' ? 'Not signed in' : 'Your playlists and what is up next')}</p>
          {c.status === 'sign-in' ? <button className="btn" onClick={() => spotifyDo('sign-in')}>Connect</button> : c.status !== 'waiting' && <button className="btn" onClick={() => run('settings_open', { page: 'music' })}>Set up</button>}
        </Empty>
      </div>
    );
  return (
    <div className="flex h-full flex-col gap-2 p-3.5">
      <Head icon={SpotifyLogo} title="Spotify">
        <button className="icon-btn sm" aria-label="Refresh" onClick={() => again(turn + 1)}><ArrowClockwise size={15} /></button>
      </Head>
      <Segmented label="Show" value={tab} options={[{ id: 'lists', name: 'Playlists' }, { id: 'next', name: 'Up next' }]} onChange={(tab) => setConfig({ ...config, tab })} />
      {tab === 'lists' ? <Lists key={`l${turn}`} visible={visible} /> : <Next key={`n${turn}`} visible={visible} />}
    </div>
  );
}
