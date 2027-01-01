import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GearSix, MagnifyingGlass, MicrophoneSlash, Pause, PencilSimple, Play, SlidersHorizontal, SpeakerSlash, Stop, Timer, X } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { useLine, useLyrics } from '../lib/lyrics';
import { discord, focus, media, moduleFor, recording, shell, useEvent, useMonitor, useSettings, type Arrival } from '../lib/store';
import { clock, duration, useNow, useRunning } from '../lib/time';
import { Glass } from '../theme/Glass';
import { useLook } from '../theme/useLook';
import { CallButtons, Face } from '../ui/call';
import { Equalizer, Ring } from '../ui/controls';
import { Art, usePosition } from '../ui/music';
import { AppIcon, useExpiry } from '../ui/notes';
import { useRegion, type Rect } from '../ui/region';
import { Transport } from '../widgets/media';
import { modeName, useLeft } from '../widgets/focus';

const TIMING = { spring: 'var(--ease-spring) .62s', smooth: 'var(--ease-out) .36s', none: 'linear 0s' } as Record<string, string>;

const ruler = document.createElement('canvas').getContext('2d')!;
/** Width of a line in the resting notch, so the notch can fit it. */
function measure(text: string) {
  ruler.font = `400 ${parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.76}px "Lexend Variable", "Segoe UI"`;
  return ruler.measureText(text).width;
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

  const [over, setOver] = useState(false);
  const [peek, setPeek] = useState(false);
  const leave = useRef(0);
  const call = cfg.showDiscord && (mode !== 'compact' || s.gaming.call) ? d.call : null;

  // A notification takes the notch over for a few seconds.
  const [note, setNote] = useState<Arrival | null>(null);
  const inNotch = s.notifications.place === 'notch';
  useEvent<Arrival>('notify:new', useCallback((n) => n.popup && inNotch && setNote(n), [inNotch]));
  useEvent<number[]>('notify:gone', useCallback((ids) => setNote((n) => (n && ids.includes(n.id) ? null : n)), []));
  const shownNote = mode === 'hide' ? null : note;

  const open = !!shownNote || (mode === 'normal' && (over || peek));
  const lyrics = useLyrics(t, cfg.showLyrics && !!t?.playing && mode !== 'hide');
  const following = cfg.showLyrics && !!t?.playing && lyrics.state === 'synced';
  const at = useLine(t, lyrics.lines, following);
  const words = following && at >= 0 ? lyrics.lines[at].text : '';
  const now = useNow('minute', open || cfg.idle === 'capsule');
  const pos = usePosition(t, open);
  const left = useLeft(f, open || cfg.idle === 'capsule' || mode === 'compact');

  // Show a new track briefly without being asked, but never over a game.
  const title = track?.playing ? track.title : null;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // The corner card already says it when that is on.
    if (!title || mode !== 'normal' || s.music.announce) return;
    setPeek(true);
    const h = setTimeout(() => setPeek(false), 3200);
    return () => clearTimeout(h);
  }, [title]);

  useEffect(() => {
    run('surface_passthrough', { on: mode !== 'normal' });
    if (mode !== 'normal') setOver(false);
  }, [mode]);

  // Two stages: the window region grows before the shape does and shrinks after it, so motion is never cut.
  const [roomy, setRoomy] = useState(false);
  useEffect(() => {
    if (open) return setRoomy(true);
    const h = setTimeout(() => setRoomy(false), 480);
    return () => clearTimeout(h);
  }, [open]);

  const style = look.theme.notch;
  const gap = style === 'capsule' ? 10 : 0;
  const musicW = t ? 320 : 0;
  const focusW = f ? 176 : 0;
  const callW = call ? 150 + Math.min(4, call.members.length) * 30 + 84 : 0;
  const busy = [t, f, call].filter(Boolean).length;
  const clockW = (cfg.showClock && busy < 3) || !busy ? 92 : 0;
  const W = shownNote ? Math.min(innerWidth - 30, 430) : Math.min(innerWidth - 30, Math.max(cfg.width * (busy || filming ? 1 : 0.62), musicW + focusW + callW + clockW + (filming ? 104 : 0) + 144));
  const H = shownNote ? Math.max(66, cfg.height) : cfg.height + (following ? 24 : 0);

  const line = cfg.idle === 'line' && mode === 'normal' && !following && !call && !filming;
  // Resting text: the words being sung, or the title over a game.
  const text = words || (following ? (at < 0 && t ? t.title : '♪') : mode === 'compact' && t ? t.title : '');
  // Wide enough for the whole song, so the notch does not change size with every line.
  const songW = useMemo(() => lyrics.lines.reduce((w, l) => Math.max(w, measure(l.text)), 0), [lyrics.lines]);
  const textW = text ? Math.ceil(Math.min(mode === 'compact' ? 260 : 380, following ? songW : measure(text))) + 2 : 0;
  const faces = call ? call.members.slice().sort((a, b) => Number(b.speaking) - Number(a.speaking)).slice(0, 5) : [];
  const parts = [filming && 52, t?.playing && 18, textW, f && 46, mode !== 'compact' && !text && 38, call && faces.length * 23 + (d.mute || d.deaf ? 22 : 0)].filter(Boolean) as number[];
  const pillW = parts.reduce((a, b) => a + b + 10, 0) + 16;
  const idle = line ? { w: 92, h: 4 } : { w: pillW, h: 26 };
  const size = open ? { w: W, h: H } : idle;
  const mid = innerWidth / 2;
  const top = open ? gap : line ? 2 : gap / 2;

  const hitW = Math.max(idle.w, 200);
  const rest: Rect = [mid - hitW / 2, 0, hitW, Math.max(cfg.trigger, line ? 1 : idle.h + top)];
  const hidden = mode === 'hide';
  useRegion(hidden ? [] : mode === 'compact' && !roomy && !open ? [[mid - idle.w / 2 - 14, 0, idle.w + 28, 46]] : roomy || open ? [[mid - W / 2 - 24, 0, W + 48, H + gap + 22]] : [rest]);

  if (hidden) return null;
  const c = clock(now, s.general.hour24);
  const radius = open ? (style === 'bar' ? Math.min(look.radius, 10) : style === 'drop' ? 26 : H / 2) : 20;
  const attached = style !== 'capsule';
  const invisible = cfg.autoHide && !open && !roomy;
  return (
    <div
      className="h-full"
      onPointerEnter={() => {
        clearTimeout(leave.current);
        setOver(true);
      }}
      onPointerLeave={() => void (leave.current = window.setTimeout(() => setOver(false), cfg.collapseDelay))}
    >
      <div
        className="absolute left-1/2"
        style={{ top, width: size.w, height: size.h, transform: 'translateX(-50%)', opacity: invisible ? 0 : mode === 'compact' ? s.gaming.opacity : cfg.opacity, transition: ['width', 'height', 'top'].map((p) => `${p} ${TIMING[cfg.animation] ?? TIMING.smooth}`).join(',') + ', opacity .25s' }}
      >
        <Glass
          at={{ cx: notchCentre(m, cfg.position), top }}
          w={W}
          h={H}
          flat={!open}
          className="size-full"
          style={{ borderRadius: attached && open ? `0 0 ${radius}px ${radius}px` : radius, transition: 'border-radius .3s', ...(line && !open ? { '--g-opacity': 0, '--g-bright': 1.5 } : {}) } as any}
        >
          <div className="size-full overflow-hidden rounded-[inherit]">
            {shownNote ? (
              <NoteCard key={shownNote.id} n={shownNote} w={W} ms={shownNote.priority && mode === 'normal' ? null : s.notifications.seconds * 1000} paused={over} done={() => setNote((x) => (x?.id === shownNote.id ? null : x))} />
            ) : open ? (
              <div className="flex h-full flex-col" style={{ width: W }}>
              <div className="flex min-h-0 flex-1 animate-[fade_.28s_.06s_both] items-center gap-3 px-4">
                {filming && (
                  <div className="flex w-23 flex-none items-center gap-2">
                    <i className="size-2.5 rounded-full bg-[#ff5c61]" />
                    <span className="num flex-1">{rec.state === 'recording' ? duration(length) : rec.state === 'saving' ? 'Saving' : '0:00'}</span>
                    <button className="icon-btn sm" aria-label="Stop recording" disabled={rec.state !== 'recording'} onClick={() => run('record_stop')}><Stop weight="fill" /></button>
                  </div>
                )}
                {f && (
                  <div className="flex flex-none items-center gap-2.5">
                    <Ring size={38} stroke={4} value={left / f.total_ms}><Timer size={16} className="text-accent" /></Ring>
                    <div className="leading-tight"><div className="num text-[1.02rem]">{duration(left)}</div><div className="text-[0.7rem] text-dim">{f.ends ? modeName(f.mode) : 'Paused'}</div></div>
                    <button className="icon-btn sm" aria-label={f.ends ? 'Pause session' : 'Resume session'} onClick={() => run('focus_toggle')}>{f.ends ? <Pause weight="fill" /> : <Play weight="fill" />}</button>
                    <button className="icon-btn sm" aria-label="End session" onClick={() => run('focus_reset')}><Stop weight="fill" /></button>
                    {t && <i className="h-7 w-px bg-line" />}
                  </div>
                )}
                {t && (
                  <>
                    <Art track={t} className="size-[72%] max-w-12 rounded-lg" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[0.88rem] font-[450]">{t.title}</div>
                      <div className="truncate text-[0.74rem] text-dim">{t.artist}</div>
                      {t.duration_ms > 0 && <div className="mt-1 h-0.75 overflow-hidden rounded-full bg-fill2"><div className="h-full bg-accent transition-[width] duration-1000 ease-linear" style={{ width: `${(pos / t.duration_ms) * 100}%` }} /></div>}
                    </div>
                    <Transport t={t} modes={false} />
                  </>
                )}
                {call && (
                  <div className={`flex items-center gap-2 ${t ? 'flex-none' : 'flex-1'}`} style={{ width: callW - 12 }}>
                    {(t || f) && <i className="h-7 w-px flex-none bg-line" />}
                    <div className="min-w-0 flex-1 leading-tight"><div className="truncate">{call.name}</div><div className="truncate text-[0.7rem] text-dim">{call.guild ?? `${call.members.length} in call`}</div></div>
                    <div className="flex flex-none gap-1.5">{faces.slice(0, 4).map((m) => <Face key={m.id} m={m} size={24} />)}</div>
                    <div className="flex flex-none"><CallButtons d={d} sm /></div>
                  </div>
                )}
                {!busy && <div className="flex-1 truncate text-dim">{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}</div>}
                {clockW > 0 && <div className="num display flex-none text-[1.02rem]">{c.h}:{c.m}<span className="ml-1 text-[0.65rem] text-dim">{c.suffix}</span></div>}
                <div className="flex flex-none">
                  <button className="icon-btn sm" aria-label="Search files" onClick={() => run('tool_open', { id: 'search' })}><MagnifyingGlass size={15} /></button>
                  <button className="icon-btn sm" aria-label="Quick settings" onClick={() => run('tool_open', { id: 'quick' })}><SlidersHorizontal size={15} /></button>
                  <button className="icon-btn sm" aria-label="Edit desktop" onClick={() => run('desktop_edit', { on: true })}><PencilSimple size={15} /></button>
                  <button className="icon-btn sm" aria-label="Settings" onClick={() => run('settings_open')}><GearSix size={15} /></button>
                </div>
              </div>
              {following && <div key={at} className="-mt-1.5 h-7 flex-none animate-[fade_.25s] truncate px-5 text-center text-[0.82rem]">{words || '♪'}</div>}
              </div>
            ) : (
              !line && (
                <div className="num flex h-full animate-[fade_.3s_.15s_both] items-center justify-center gap-2.5 px-3 text-[0.74rem]">
                  {filming && <span className="flex flex-none items-center gap-1.5" aria-label="Recording the screen"><i className="size-2 rounded-full bg-[#ff5c61]" />{duration(length)}</span>}
                  {t?.playing && <Equalizer />}
                  {text && <span key={text} className="flex-none animate-[fade_.2s] truncate text-center text-[0.76rem]" style={{ width: textW }}>{text}</span>}
                  {f && <span className="text-accent">{duration(left)}</span>}
                  {mode !== 'compact' && !text && <span>{c.h}:{c.m}</span>}
                  {call && (
                    <span className="flex flex-none items-center gap-1.25">
                      {faces.map((m) => <Face key={m.id} m={m} size={18} />)}
                      {d.deaf ? <SpeakerSlash size={14} weight="fill" className="text-[#ff7b7d]" /> : d.mute ? <MicrophoneSlash size={14} weight="fill" className="text-[#ff7b7d]" /> : null}
                    </span>
                  )}
                </div>
              )
            )}
          </div>
        </Glass>
      </div>
    </div>
  );
}

function NoteCard({ n, w, ms, paused, done }: { n: Arrival; w: number; ms: number | null; paused: boolean; done: () => void }) {
  useExpiry(ms, paused, done);
  return (
    <div className="relative flex h-full animate-[fade_.28s_.06s_both]" style={{ width: w }}>
      <button className="flex min-w-0 flex-1 items-center gap-3 pr-11 pl-5 text-left" aria-label={`Open ${n.name}`} onClick={() => { if (n.id > 0) run('notify_open', { id: n.id }); done(); }}>
        <AppIcon icon={n.icon} name={n.name} size={34} />
        <span className="min-w-0 flex-1 leading-snug">
          <span className="flex items-baseline gap-2"><span className="truncate text-[0.9rem] font-[450]">{n.title}</span><span className="flex-none text-[0.7rem] text-dim">{n.name}</span></span>
          <span className="block truncate text-[0.78rem] text-dim">{n.body.replace(/\n/g, ' ') || 'Preview hidden'}</span>
        </span>
      </button>
      <button className="icon-btn sm absolute top-1/2 right-3.5 -translate-y-1/2" aria-label="Dismiss" onClick={() => { if (n.id > 0) run('notify_read', { ids: [n.id] }); done(); }}><X size={13} /></button>
    </div>
  );
}

/** The notch window is clamped to the monitor, so its centre is not always exactly at the chosen position. */
function notchCentre(m: ReturnType<typeof useMonitor>, position: number) {
  const mw = m.w / m.scale;
  const half = innerWidth / 2;
  return Math.max(half, Math.min(mw - half, mw * position));
}
