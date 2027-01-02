import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { MicrophoneSlash, SpeakerSlash, Stop, Timer, X } from '@phosphor-icons/react';
import { fileUrl, run } from '../lib/bridge';
import { useLine, useLyrics } from '../lib/lyrics';
import { discord, focus, games, media, moduleFor, patch, recording, shell, useEvent, useMonitor, useSettings, type Arrival } from '../lib/store';
import { clock, duration, useNow, useRunning } from '../lib/time';
import { hex } from '../theme/theme';
import { useLook } from '../theme/useLook';
import { Face } from '../ui/call';
import { Equalizer } from '../ui/controls';
import { Art } from '../ui/music';
import { AppIcon, useExpiry } from '../ui/notes';
import { useRegion, type Rect } from '../ui/region';
import { useLeft } from '../widgets/focus';
import { tabs, useCallTime, type TabId } from './notch/tabs';

const TIMING = { spring: 'var(--ease-spring) .58s', smooth: 'var(--ease-out) .36s', none: 'linear 0s' } as Record<string, string>;
/** Rows the open notch is made of: padding, the tabs, and a line of lyrics. */
const HEAD = 46;
const LINE = 24;

const ruler = document.createElement('canvas').getContext('2d')!;
/** Width of a line, so the notch can fit it. */
function measure(text: string, rem: number, weight = 400) {
  ruler.font = `${weight} ${parseFloat(getComputedStyle(document.documentElement).fontSize) * rem}px "Lexend Variable", "Segoe UI"`;
  return Math.ceil(ruler.measureText(text).width);
}

export default function Notch() {
  const look = useLook();
  const s = useSettings();
  const m = useMonitor();
  const cfg = moduleFor(s, 'notch', m.key);
  const sh = shell.use();
  const track = media.use();
  const session = focus.use();
  const d = discord.use();
  const rec = recording.use();
  const filming = rec.state !== 'off';
  const length = useRunning(rec.since);
  const gaming = s.gaming.auto && sh.fullscreen === m.id;
  const mode: 'normal' | 'compact' | 'hide' = gaming ? (s.gaming.notch as 'compact' | 'hide') : 'normal';
  const t = cfg.showMusic ? track : null;
  const f = cfg.showFocus ? session : null;
  const call = cfg.showDiscord && (mode !== 'compact' || s.gaming.call) ? d.call : null;
  const callMs = useCallTime(d);
  const playable = !!games.use()?.some((g) => !g.hidden) && cfg.showGames;

  const [over, setOver] = useState(false);
  const [peek, setPeek] = useState(false);
  const leave = useRef(0);

  // A notification takes the notch over for a few seconds.
  const [note, setNote] = useState<Arrival | null>(null);
  const inNotch = s.notifications.enabled && s.notifications.place === 'notch';
  useEvent<Arrival>('notify:new', useCallback((n) => n.popup && inNotch && setNote(n), [inNotch]));
  useEvent<number[]>('notify:gone', useCallback((ids) => setNote((n) => (n && ids.includes(n.id) ? null : n)), []));
  // Turning notifications off, or moving them elsewhere, takes away one that is waiting here.
  useEffect(() => void (inNotch || setNote(null)), [inNotch]);
  // Only the ones allowed during games arrive at all. One that was already up goes when the game starts.
  const shownNote = gaming && s.gaming.notifications === 'hide' ? null : note;

  const open = !!shownNote || (mode === 'normal' && (over || peek));
  const lyrics = useLyrics(t, cfg.showLyrics && !!t?.playing && mode !== 'hide');
  const following = cfg.showLyrics && !!t?.playing && lyrics.state === 'synced';
  const at = useLine(t, lyrics.lines, following);
  const words = following && at >= 0 ? lyrics.lines[at].text : '';
  const now = useNow('minute', open || cfg.idle === 'capsule');
  const left = useLeft(f, !open);

  // The tab follows what is going on until one is chosen, and starts over the next time the notch opens.
  const [picked, pick] = useState<TabId | null>(null);
  const natural: TabId = call ? 'call' : t ? 'music' : f ? 'timer' : 'more';
  const shown = tabs.filter((x) => (x.id !== 'call' || call) && (x.id !== 'games' || playable));
  const tab = shown.find((x) => x.id === picked) ?? tabs.find((x) => x.id === natural)!;
  useEffect(() => {
    if (open) return;
    const h = setTimeout(() => pick(null), 500);
    return () => clearTimeout(h);
  }, [open]);

  // Show a new track briefly without being asked, but never over a game or a maximised program.
  const title = track?.playing ? track.title : null;
  const covered = sh.covered.includes(m.id);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // The corner card already says it when that is on.
    if (!title || !t || mode !== 'normal' || covered || s.music.announce) return;
    setPeek(true);
    const h = setTimeout(() => setPeek(false), 3200);
    return () => clearTimeout(h);
  }, [title]);

  useEffect(() => {
    run('surface_passthrough', { on: mode !== 'normal' });
    if (mode !== 'normal') setOver(false);
  }, [mode]);

  // Files dragged here go on the shelf.
  const droppable = useRef(false);
  droppable.current = mode === 'normal';
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      if (!droppable.current) return;
      clearTimeout(leave.current);
      if (p.type === 'enter') {
        pick('files');
        setOver(true);
      } else if (p.type === 'leave') setOver(false);
      else if (p.type === 'drop') {
        run('shelf_add', { paths: p.paths });
        leave.current = window.setTimeout(() => setOver(false), 1800);
      }
    });
    return () => void off.then((f) => f());
  }, []);

  const date = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  const c = clock(now, s.general.hour24);
  const time = `${c.h}:${c.m}`;
  const side: ReactNode = filming ? (
    <button className="btn !h-8 !px-3" aria-label="Stop recording" disabled={rec.state !== 'recording'} onClick={() => run('record_stop')}><i className="size-2.5 rounded-full bg-[#ff5c61]" /><span className="num">{rec.state === 'saving' ? 'Saving' : duration(length)}</span><Stop size={12} weight="fill" /></button>
  ) : tab.id === 'music' ? (
    <button
      className={`btn !h-8 !px-4 font-[450] ${s.music.lyrics && cfg.showLyrics ? 'primary' : ''}`}
      aria-pressed={s.music.lyrics && cfg.showLyrics}
      title="Looks the words up on lrclib.net by title and artist"
      onClick={() => patch(s.music.lyrics && cfg.showLyrics ? { notch: { showLyrics: false } } : { music: { lyrics: true }, notch: { showLyrics: true } })}
    >
      Lyrics
    </button>
  ) : cfg.showClock ? (
    <span className="flex-none pr-1.5 text-[0.8rem] whitespace-nowrap"><span data-date className="text-dim">{date}</span><span className="num ml-2.5 font-[450]">{time}</span></span>
  ) : null;

  const room = innerWidth - 2 * 24;
  const sideW = cfg.showClock && !filming ? measure(`${date}   ${time}`, 0.8, 450) + 24 : 110;
  const W = Math.min(room, shownNote ? 420 : Math.max(cfg.width, 28 + shown.length * parseFloat(getComputedStyle(document.documentElement).fontSize) * 2.35 + sideW));
  const sung = following && tab.id === 'music';
  const H = shownNote ? 74 : tab.h + (sung ? LINE : 0);

  // At rest ---------------------------------------------------------------------------------------------------
  // Over a maximised program it thins out to a line, unless someone is talking or the screen is being recorded.
  const quiet = mode === 'normal' && !call && !filming && (covered || (!t?.playing && !f && cfg.idle === 'line'));
  const text = words || (following ? (at < 0 && t ? t.title : '♪') : t?.playing && !call ? t.title : '');
  // Wide enough for the whole song, so the notch does not change size with every line.
  const songW = useMemo(() => lyrics.lines.reduce((w, l) => Math.max(w, measure(l.text, 0.82, 450)), 0), [lyrics.lines]);
  const textW = text ? Math.min(mode === 'compact' ? 260 : 340, Math.max(70, following ? songW : measure(text, 0.82, 450))) + 2 : 0;
  const faces = call ? call.members.slice().sort((a, b) => Number(b.speaking) - Number(a.speaking)).slice(0, 5) : [];
  const big = !!call && mode === 'normal';
  const faceSize = big ? 36 : 20;
  const quietCall = call && (d.mute || d.deaf);
  const parts = [
    filming && 54,
    t?.playing && 24,
    textW,
    t?.playing && 14,
    f && measure(duration(left), 0.82, 450) + 20,
    !text && !filming && !f && mode === 'normal' && measure(call ? duration(callMs) : time, 0.82, 450) + 6,
    call && faces.length * (faceSize + 10) - 10,
    quietCall && 16,
  ].filter(Boolean) as number[];
  const idle = quiet ? { w: 92, h: 4 } : { w: parts.reduce((a, b) => a + b + 12, -12) + 28, h: big ? 52 : 34 };
  const size = open ? { w: W, h: H } : idle;
  const mid = innerWidth / 2;

  // Two stages: the window region grows before the shape does and shrinks after it, so motion is never cut.
  const want = open ? [W, H] : [0, 0];
  const [reach, setReach] = useState([0, 0]);
  useEffect(() => {
    setReach((r) => [Math.max(r[0], want[0]), Math.max(r[1], want[1])]);
    const h = setTimeout(() => setReach(want), 560);
    return () => clearTimeout(h);
  }, [want[0], want[1]]);
  const roomy = reach[0] > 0;
  // Over a game there is nothing to see unless there is something to say, or it would cover the game for no reason.
  const bare = !open && (mode === 'hide' || (mode === 'compact' && !parts.length));
  const hidden = bare && !roomy;
  const hitW = Math.max(idle.w + 28, 200);
  const rest: Rect = mode === 'compact' ? [mid - idle.w / 2 - 16, 0, idle.w + 32, idle.h + 12] : [mid - hitW / 2, 0, hitW, Math.max(cfg.trigger, quiet ? 1 : idle.h + 1)];
  const full: Rect = [mid - Math.max(W, reach[0]) / 2 - 26, 0, Math.max(W, reach[0]) + 52, Math.max(H, reach[1]) + 24];
  useRegion(hidden ? [] : roomy || open ? [full] : [rest]);

  if (hidden) return null;
  const invisible = bare || (cfg.autoHide && !open && !roomy);
  const View = tab.view;
  const glow = shownNote ? 'note' : open ? (tab.id === 'call' ? 'call' : tab.id === 'music' && t?.art ? 'art' : 'look') : 'none';
  // Always black, so its text is always white whatever the panels are made of.
  const vars = { '--tint': '14 13 16', '--text': '255 255 255', '--accent': hex(look.theme.accent).join(' '), '--accent2': hex(look.theme.accent2).join(' '), '--ear': open ? '16px' : quiet ? '0px' : '10px' } as CSSProperties;
  return (
    <div className="h-full">
      <div
        className="absolute top-0 left-1/2"
        onPointerEnter={() => {
          if (mode !== 'normal') return;
          clearTimeout(leave.current);
          setOver(true);
        }}
        onPointerLeave={() => void (leave.current = window.setTimeout(() => setOver(false), cfg.collapseDelay))}
        // Around the resting shape, so a pointer thrown at the top edge still lands on it.
        style={{ width: open ? size.w : hitW, height: open ? size.h : Math.max(cfg.trigger, size.h), transform: 'translateX(-50%)' }}
      >
        <div
          className="notch mx-auto"
          data-open={open}
          style={{ ...vars, width: size.w, height: size.h, borderRadius: `0 0 ${open ? 26 : quiet ? 4 : big ? 22 : 15}px ${open ? 26 : quiet ? 4 : big ? 22 : 15}px`, opacity: invisible ? 0 : mode === 'compact' ? s.gaming.opacity : cfg.opacity, transition: `width ${TIMING[cfg.animation] ?? TIMING.smooth}, height ${TIMING[cfg.animation] ?? TIMING.smooth}, border-radius .3s, opacity .25s` }}
        >
          <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
            <Glow kind={glow} art={t?.art ? fileUrl(t.art) : null} />
            {shownNote ? (
              <NoteCard key={shownNote.id} n={shownNote} w={W} ms={shownNote.priority && mode === 'normal' ? null : s.notifications.seconds * 1000} paused={over} done={() => setNote((x) => (x?.id === shownNote.id ? null : x))} />
            ) : open ? (
              <div className="absolute inset-y-0 left-1/2 flex -translate-x-1/2 flex-col px-3.5 pb-3" style={{ width: W }}>
                <div className="flex flex-none items-center justify-between" style={{ height: HEAD }}>
                  <div role="tablist" aria-label="Notch" className="flex animate-[fade_.25s_.05s_both]">
                    {shown.map((x) => <button key={x.id} role="tab" aria-selected={x.id === tab.id} aria-label={x.name} title={x.name} className="notch-tab" onClick={() => pick(x.id)}><x.icon size={17} weight={x.id === 'more' ? 'fill' : 'regular'} /></button>)}
                  </div>
                  <div className="animate-[fade_.25s_.05s_both]">{side}</div>
                </div>
                {sung && <div key={at} className="flex-none animate-[fade_.25s] truncate px-1 text-[0.86rem]" style={{ height: LINE }}>{words || '♪'}</div>}
                <div key={tab.id} role="tabpanel" aria-label={tab.name} className="min-h-0 flex-1 animate-[fade_.28s_.06s_both] px-0.5"><View /></div>
              </div>
            ) : (
              !quiet && (
                <div className="num flex h-full animate-[fade_.3s_.15s_both] items-center justify-center gap-3 text-[0.82rem] font-[450]">
                  {filming && <span className="flex w-13.5 flex-none items-center gap-1.5" aria-label="Recording the screen"><i className="size-2 rounded-full bg-[#ff5c61]" />{duration(length)}</span>}
                  {t?.playing && <Art track={t} className="size-6 rounded-[6px]" />}
                  {text && <span key={text} className="flex-none animate-[fade_.2s] truncate text-center" style={{ width: textW }}>{text}</span>}
                  {call && <span className="flex flex-none items-center gap-2.5">{faces.map((m) => <span key={m.id} className={m.speaking ? '' : 'opacity-75'}><Face m={m} size={faceSize} /></span>)}</span>}
                  {quietCall && (d.deaf ? <SpeakerSlash size={16} weight="fill" className="flex-none text-[#ff7b7d]" /> : <MicrophoneSlash size={16} weight="fill" className="flex-none text-[#ff7b7d]" />)}
                  {f && <span className="flex flex-none items-center gap-1.5"><Timer size={14} weight="bold" className={f.ends ? '' : 'opacity-50'} />{duration(left)}</span>}
                  {!text && !filming && !f && mode === 'normal' && <span>{call ? duration(callMs) : time}</span>}
                  {t?.playing && <Equalizer />}
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Colour rising from the bottom edge: the cover's own, the call's blue and green, or the look's. Black at the top, where it meets the screen edge. */
function Glow({ kind, art }: { kind: 'none' | 'note' | 'call' | 'art' | 'look'; art: string | null }) {
  const paint = {
    none: 'none',
    call: 'linear-gradient(100deg, #5566dd 0%, #2b3f86 38%, #15604a 66%, #2f9f6b 100%)',
    note: 'radial-gradient(95% 190% at 4% 105%, rgb(var(--accent) / .75), rgb(var(--accent) / .28) 48%, transparent 80%)',
    look: 'radial-gradient(85% 130% at 14% 118%, rgb(var(--accent) / .62), transparent 74%), radial-gradient(75% 120% at 92% 125%, rgb(var(--accent2) / .34), transparent 72%)',
    art: 'none',
  }[kind];
  return (
    <div className="notch-glow" style={{ opacity: kind === 'none' ? 0 : 1 }} aria-hidden>
      {kind === 'art' && art ? <img src={art} alt="" draggable={false} className="absolute top-[-60%] left-[-10%] h-[240%] w-[120%] max-w-none object-cover opacity-85 blur-[34px] saturate-125" /> : <div className="absolute inset-0" style={{ background: paint }} />}
      {kind !== 'note' && <div className="absolute inset-0" style={{ background: `linear-gradient(#000 4%, rgb(0 0 0 / ${kind === 'call' ? 0.35 : 0.62}) 55%, rgb(0 0 0 / ${kind === 'call' ? 0.05 : 0.3}))` }} />}
    </div>
  );
}

function NoteCard({ n, w, ms, paused, done }: { n: Arrival; w: number; ms: number | null; paused: boolean; done: () => void }) {
  useExpiry(ms, paused, done);
  return (
    <div className="group absolute inset-y-0 left-1/2 flex -translate-x-1/2 animate-[fade_.28s_.06s_both]" style={{ width: w }}>
      <button className="flex min-w-0 flex-1 items-center gap-3.5 pr-5 pl-4.5 text-left" aria-label={`Open ${n.name}`} onClick={() => { if (n.id > 0) run('notify_open', { id: n.id }); done(); }}>
        {/* Windows passes on neither the sender's picture nor whether there is one, so their first letter stands in. */}
        <span className="relative flex-none">
          <span className="grid size-11 place-items-center rounded-full bg-black/45 text-[1.15rem] font-[500] shadow-[0_0_0_2px_rgb(var(--accent))]">{[...n.title.trim()][0]?.toUpperCase() ?? '?'}</span>
          <span className="absolute -right-1.5 -bottom-1 grid size-5.5 place-items-center overflow-hidden rounded-full bg-black p-0.5"><AppIcon icon={n.icon} name={n.name} size={17} /></span>
        </span>
        <span className="min-w-0 flex-1 leading-snug">
          <span className="flex items-baseline gap-2"><span className="min-w-0 flex-1 truncate text-[0.96rem] font-[500]">{n.title}</span><span className="flex-none text-[0.78rem] text-dim transition-opacity group-hover:opacity-0">{n.name}</span></span>
          <span className="block truncate text-[0.88rem] text-ink/85">{n.body.replace(/\n/g, ' ') || 'Preview hidden'}</span>
        </span>
      </button>
      <button className="icon-btn sm absolute top-2 right-3.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label="Dismiss" onClick={() => { if (n.id > 0) run('notify_read', { ids: [n.id] }); done(); }}><X size={13} /></button>
    </div>
  );
}
