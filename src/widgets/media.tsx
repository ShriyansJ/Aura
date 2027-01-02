import { useEffect, useRef, useState } from 'react';
import { ImageSquare, Pause, Play, Repeat, RepeatOnce, Shuffle, SkipBack, SkipForward, SpeakerHigh, SpeakerLow, SpeakerSlash } from '@phosphor-icons/react';
import { open } from '@tauri-apps/plugin-dialog';
import { call, fileUrl, report } from '../lib/bridge';
import { useLine, useLyrics } from '../lib/lyrics';
import { control, media, useSettings, type Track } from '../lib/store';
import { duration } from '../lib/time';
import { Slider } from '../ui/controls';
import { Art, sourceName, usePosition } from '../ui/music';
import { Empty } from './parts';
import type { WidgetProps } from './registry';

export function Transport({ t, modes = true }: { t: Track; modes?: boolean }) {
  return (
    <div className={`flex items-center ${modes ? 'justify-between' : 'gap-1'}`}>
      {modes && (
        <button className={`icon-btn ${t.shuffle ? 'on' : ''}`} aria-label="Shuffle" aria-pressed={!!t.shuffle} disabled={!t.can_shuffle} onClick={() => control('shuffle')}><Shuffle size={18} /></button>
      )}
      <button className="icon-btn" aria-label="Previous" disabled={!t.can_previous} onClick={() => control('previous')}><SkipBack size={18} weight="fill" /></button>
      <button className="icon-btn" style={{ width: '2.35rem', height: '2.35rem' }} aria-label={t.playing ? 'Pause' : 'Play'} onClick={() => control('toggle')}>
        {t.playing ? <Pause size={22} weight="fill" /> : <Play size={22} weight="fill" />}
      </button>
      <button className="icon-btn" aria-label="Next" disabled={!t.can_next} onClick={() => control('next')}><SkipForward size={18} weight="fill" /></button>
      {modes && (
        <button className={`icon-btn ${t.repeat && t.repeat !== 'none' ? 'on' : ''}`} aria-label="Repeat" disabled={!t.can_repeat} onClick={() => control('repeat')}>
          {t.repeat === 'track' ? <RepeatOnce size={18} /> : <Repeat size={18} />}
        </button>
      )}
    </div>
  );
}

export function Progress({ t, active = true }: { t: Track; active?: boolean }) {
  const pos = usePosition(t, active);
  const [drag, setDrag] = useState<number | null>(null);
  if (t.duration_ms <= 0) return null;
  const at = drag ?? pos;
  const from = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * t.duration_ms;
  };
  return (
    <div className="num flex items-center gap-2.5 text-[0.72rem] text-dim">
      <div
        className="group flex h-4 flex-1 items-center"
        onPointerDown={(e) => {
          if (!t.can_seek) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(from(e));
        }}
        onPointerMove={(e) => drag !== null && setDrag(from(e))}
        onPointerUp={(e) => {
          if (drag === null) return;
          control('seek', from(e));
          setTimeout(() => setDrag(null), 500);
        }}
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-fill2 transition-[height] group-hover:h-1.5">
          <div className="h-full rounded-full bg-ink" style={{ width: `${(at / t.duration_ms) * 100}%` }} />
        </div>
      </div>
      <span>{duration(at)} / {duration(t.duration_ms)}</span>
    </div>
  );
}

/** The player's own volume, the same one the Windows mixer shows. */
function useVolume(t: Track | null, active: boolean) {
  const [v, set] = useState<number | null>(null);
  const source = t?.source;
  useEffect(() => {
    if (!source || !active) return;
    let live = true;
    const read = () => call<number | null>('media_volume').then((x) => live && set(x), () => live && set(null));
    read();
    // Windows has no session for a player until it makes a sound.
    const h = setTimeout(read, 1500);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [source, t?.playing, active]);
  const next = useRef<number | null>(null);
  const change = (x: number) => {
    set(x);
    if (next.current === null) setTimeout(() => {
      call('media_volume_set', { value: next.current }).catch(report);
      next.current = null;
    }, 40);
    next.current = x;
  };
  return [v, change] as const;
}

export function Music({ h, visible }: WidgetProps) {
  const t = media.use();
  const [vol, setVol] = useState(false);
  const [volume, setVolume] = useVolume(t, visible);
  // Heights in rem, because the text grows with the interface size and the widget does not.
  const tall = h / (16 * useSettings().appearance.scale);
  const small = tall < 8.1;
  // The line being sung, when lyrics are on and there is room for two rows of it.
  const fits = tall >= 10.7;
  const lyrics = useLyrics(t, visible && !!t?.playing && fits);
  const following = !!t?.playing && lyrics.state === 'synced' && fits;
  const at = useLine(t, lyrics.lines, following);
  if (!t)
    return (
      <Empty>
        <p className="text-ink">Nothing is playing</p>
        <p className="text-[0.76rem]">Start something in Spotify, a browser or any player and it appears here.</p>
      </Empty>
    );
  const line = following ? lyrics.lines[at]?.text || '♪' : null;
  const roomy = tall >= 12.9;
  // What the padding, the lyrics, the bar and the buttons leave for the song itself. The player's name needs a third row.
  const head = tall - 1.75 - (small ? 0 : 3.85) - (line === null ? 0 : roomy ? 3.45 : 2.6);
  return (
    <div className="flex h-full flex-col justify-between gap-1 p-3.5">
      <div className="flex min-h-0 flex-1 items-center gap-3.5">
        <Art track={t} className={`aspect-square rounded-[calc(var(--radius)*.55)] ${small ? 'h-full' : 'h-full max-h-28'}`} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[0.98rem] font-[450]">{t.title}</div>
          <div className="truncate text-dim">{t.artist}</div>
          {head >= 3.75 && <div className="mt-1 truncate text-[0.7rem] text-faint">{sourceName(t.source)}</div>}
        </div>
        {!small && volume !== null && (
          <button className={`icon-btn sm self-start ${vol ? 'on' : ''}`} aria-label="Volume" aria-expanded={vol} onClick={() => setVol(!vol)}>
            {volume === 0 ? <SpeakerSlash size={16} /> : volume < 0.5 ? <SpeakerLow size={16} /> : <SpeakerHigh size={16} />}
          </button>
        )}
        {small && <Transport t={t} modes={false} />}
      </div>
      {/* Always two rows high, so the rest stays put when a long line follows a short one. */}
      {line !== null && (
        <div data-line className={`flex flex-none items-center font-[420] ${roomy ? 'h-[3.2rem] text-[1.02rem] leading-snug' : 'h-[2.35rem] text-[0.88rem] leading-[1.3]'}`}>
          <div key={at} className="line-clamp-2 animate-[fade_.25s]">{line}</div>
        </div>
      )}
      {!small && (vol && volume !== null ? (
        <div className="num flex h-4 items-center gap-2.5 text-[0.72rem] text-dim">
          <Slider label="Volume" value={volume} min={0} max={1} step={0.01} onChange={setVolume} />
          <span className="w-8 flex-none text-right">{Math.round(volume * 100)}%</span>
        </div>
      ) : (
        <Progress t={t} active={visible} />
      ))}
      {!small && <Transport t={t} />}
    </div>
  );
}

export async function pickImages(): Promise<string[]> {
  const sel = await open({ multiple: true, filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }] });
  return sel ? call<string[]>('photos_import', { paths: sel }) : [];
}

export function Photos({ config, setConfig, w, h, visible }: WidgetProps) {
  const images: string[] = config.images ?? [];
  const board = config.style === 'board';
  const many = (config.style ?? 'prints') === 'prints' || board;
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!visible || images.length < (board ? 4 : many ? 3 : 2)) return;
    const t = setInterval(() => setI((n) => n + 1), Math.max(5, config.seconds ?? 20) * 1000);
    return () => clearInterval(t);
  }, [visible, images.length, many, config.seconds]);
  if (!images.length)
    return (
      <Empty>
        <ImageSquare size={30} weight="duotone" className="text-accent" />
        <button className="btn" onClick={() => void pickImages().then((p) => p.length && setConfig({ ...config, images: p }), report)}>Choose pictures</button>
      </Empty>
    );
  const at = (k: number) => fileUrl(images[(i + k) % images.length]);
  if (!many) return <img key={i} src={at(0)} alt="" draggable={false} className="size-full animate-[fade_.8s] rounded-[inherit] object-cover" />;
  if (board) {
    // One large picture and up to two beside it, edge to edge with even gaps.
    const n = Math.min(3, images.length);
    return (
      <div className="grid size-full gap-1.5 p-3" style={{ gridTemplateColumns: n > 1 ? '3fr 2fr' : '1fr', gridTemplateRows: n > 2 ? '1fr 1fr' : '1fr' }}>
        {Array.from({ length: n }, (_, k) => <img key={`${k}${at(k)}`} src={at(k)} alt="" draggable={false} className={`size-full min-h-0 animate-[fade_.8s] rounded-[calc(var(--radius)*.7)] object-cover ${k === 0 && n > 2 ? 'row-span-2' : ''}`} />)}
      </div>
    );
  }
  const pair = images.length > 1;
  const pw = pair ? w * 0.56 : Math.min(w, h * 0.84) * 0.86;
  const print = (k: number, cls: string, rot: number) => (
    <figure className={`absolute bg-[#f4f0ee] shadow-[0_4px_12px_rgb(0_0_0/.45)] transition-transform duration-500 ease-spring hover:z-10 hover:scale-105 ${cls}`} style={{ width: pw, padding: `${pw * 0.05}px ${pw * 0.05}px ${pw * 0.2}px`, rotate: `${rot}deg` }}>
      <img key={at(k)} src={at(k)} alt="" draggable={false} className="aspect-square w-full animate-[fade_.8s] object-cover" />
    </figure>
  );
  return (
    <div className="relative size-full">
      {pair && print(1, 'right-[4%] top-[12%]', 11)}
      {print(0, pair ? 'left-[4%] top-[4%]' : 'left-[7%] top-[5%]', pair ? -10 : -3)}
    </div>
  );
}
