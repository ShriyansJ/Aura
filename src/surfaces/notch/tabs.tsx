import { feed } from '../../lib/cat';
import { useEffect, useState, type ReactNode } from 'react';
import { CheckCircle, CirclesFour, Circle, ClipboardText, FileText, Folder, GameController, Headphones, Heart, House, Lightning, ListChecks, Microphone, MicrophoneSlash, MusicNote, Palette, Pause, Phone, PhoneDisconnect, Play, Record, SkipBack, SkipForward, SpeakerHigh, SpeakerSlash, Stop, Timer, type Icon } from '@phosphor-icons/react';
import { clipText, useCopied } from '../../apps/Clipboard';
import type { Power } from '../../apps/Quick';
import { startRecording } from '../../apps/Record';
import { call, report, run } from '../../lib/bridge';
import { inOrder, type Plan } from '../../lib/plan';
import { clips, control, discord, discordDo, focus, media, patch, recording, useEvent, useRecords, useSettings, type DiscordView } from '../../lib/store';
import { day, duration, useRunning } from '../../lib/time';
import { applyTheme } from '../../theme/apply';
import { themes } from '../../theme/theme';
import { Face } from '../../ui/call';
import { Pill } from '../../ui/controls';
import { Dots } from '../../ui/Dots';
import { Poster, useGames } from '../../ui/games';
import { brief, micIcon, ProgramIcon, speakerIcon, useMixer } from '../../ui/mixer';
import { Art, usePosition } from '../../ui/music';
import { modeName, modes, startFocus, useLeft } from '../../widgets/focus';
import { Cover, type ShelfItem } from '../../widgets/utility';

export type TabId = 'call' | 'music' | 'sound' | 'timer' | 'tasks' | 'clipboard' | 'files' | 'games' | 'more';
export const tabs: { id: TabId; name: string; icon: Icon; /** Height of the open notch. */ h: number; view: () => ReactNode }[] = [
  { id: 'call', name: 'Call', icon: Phone, h: 228, view: CallTab },
  { id: 'music', name: 'Music', icon: MusicNote, h: 146, view: MusicTab },
  { id: 'sound', name: 'Sound', icon: SpeakerHigh, h: 190, view: SoundTab },
  { id: 'timer', name: 'Focus timer', icon: Timer, h: 126, view: TimerTab },
  { id: 'tasks', name: 'Today', icon: ListChecks, h: 196, view: TasksTab },
  { id: 'clipboard', name: 'Clipboard', icon: ClipboardText, h: 196, view: ClipTab },
  { id: 'files', name: 'File shelf', icon: Folder, h: 156, view: FilesTab },
  { id: 'games', name: 'Games', icon: GameController, h: 196, view: GamesTab },
  { id: 'more', name: 'More', icon: CirclesFour, h: 134, view: MoreTab },
];

/** A line of text with one button, for a tab that has nothing to show. */
const Bare = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="flex h-full items-center justify-between gap-4 pb-1 pl-1 text-dim"><p>{children}</p>{action}</div>;

/* Music -------------------------------------------------------------------------------------------------- */

function MusicTab() {
  const t = media.use();
  const pos = usePosition(t);
  const [drag, setDrag] = useState<number | null>(null);
  if (!t) return <Bare>Nothing is playing. Start something in any player and it appears here.</Bare>;
  const at = drag ?? pos;
  const from = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * t.duration_ms;
  };
  return (
    <div className="flex h-full flex-col justify-between">
      <div className="flex items-center gap-3.5">
        <Art track={t} className="size-15 rounded-xl" />
        <div className="min-w-0 flex-1 leading-snug">
          <div className="truncate text-[1.02rem] font-[500]">{t.title}</div>
          <div className="truncate text-[0.86rem] text-dim">{t.artist}</div>
        </div>
        <div className="flex flex-none items-center gap-1.5">
          <button className="icon-btn" aria-label="Previous" disabled={!t.can_previous} onClick={() => control('previous')}><SkipBack size={19} weight="fill" /></button>
          <button className="icon-btn !size-10" aria-label={t.playing ? 'Pause' : 'Play'} onClick={() => control('toggle')}>{t.playing ? <Pause size={24} weight="fill" /> : <Play size={24} weight="fill" />}</button>
          <button className="icon-btn" aria-label="Next" disabled={!t.can_next} onClick={() => control('next')}><SkipForward size={19} weight="fill" /></button>
        </div>
      </div>
      {t.duration_ms > 0 && (
        <div className="num flex items-center gap-3 px-1 text-[0.76rem] text-dim">
          <span className="w-8 text-right">{duration(at)}</span>
          <div
            className="flex h-4 flex-1 items-center"
            onPointerDown={(e) => { if (t.can_seek) { e.currentTarget.setPointerCapture(e.pointerId); setDrag(from(e)); } }}
            onPointerMove={(e) => drag !== null && setDrag(from(e))}
            onPointerUp={(e) => { if (drag !== null) { control('seek', from(e)); setTimeout(() => setDrag(null), 500); } }}
          >
            <div className="h-1 w-full overflow-hidden rounded-full bg-ink/25"><div className="h-full rounded-full bg-ink" style={{ width: `${(at / t.duration_ms) * 100}%` }} /></div>
          </div>
          <span className="w-8">{duration(t.duration_ms)}</span>
        </div>
      )}
    </div>
  );
}

/* Call --------------------------------------------------------------------------------------------------- */

/** When AURA first saw the current call. Discord does not say when it began. */
let seen = { id: '', at: 0 };
export function useCallTime(d: DiscordView) {
  const id = d.call?.id ?? '';
  if (id !== seen.id) seen = { id, at: id ? Date.now() : 0 };
  return useRunning(seen.at);
}

function CallTab() {
  const d = discord.use();
  const ms = useCallTime(d);
  if (!d.call) return <Bare>The call has ended.</Bare>;
  const all = d.call.members.slice().sort((a, b) => Number(b.speaking) - Number(a.speaking));
  const few = all.slice(0, 4);
  const wide = 'btn !h-10 !min-w-0 !flex-1 text-[0.9rem] font-[450]';
  const time = duration(ms);
  return (
    <div className="flex h-full flex-col justify-between">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
        <div data-people className="flex items-center justify-center gap-4">
          {few.map((m) => (
            <div key={m.id} className="w-15 flex-none text-center">
              <span className="mx-auto block w-fit"><Face m={m} size={46} /></span>
              <span className={`mt-1.5 block truncate text-[0.78rem] ${m.speaking ? 'font-[450]' : 'text-dim'}`}>{m.name}</span>
            </div>
          ))}
          {all.length > few.length && <span className="text-dim">+{all.length - few.length}</span>}
        </div>
        <span data-time className="flex-none" title={[d.call.name, d.call.guild].filter(Boolean).join(', ')}><Dots text={time.length < 5 ? `0${time}` : time} height={20} /></span>
      </div>
      <div className="flex gap-2">
        <button className={`${wide} ${d.mute || d.deaf ? '!bg-ink !text-tint' : ''}`} aria-pressed={d.mute} aria-label={d.mute ? 'Unmute' : 'Mute'} onClick={() => discordDo('mute')}>{d.mute || d.deaf ? <MicrophoneSlash size={17} /> : <Microphone size={17} />}{d.mute ? 'Unmute' : 'Mute'}</button>
        <button className={`${wide} ${d.deaf ? '!bg-ink !text-tint' : ''}`} aria-pressed={d.deaf} aria-label={d.deaf ? 'Undeafen' : 'Deafen'} onClick={() => discordDo('deafen')}>{d.deaf ? <SpeakerSlash size={17} /> : <Headphones size={17} />}{d.deaf ? 'Undeafen' : 'Deafen'}</button>
        <button className={`${wide} !bg-[#e05a4f] hover:!bg-[#ea6a5f]`} aria-label="Leave call" onClick={() => discordDo('leave')}><PhoneDisconnect size={17} />Leave</button>
      </div>
    </div>
  );
}

/* Sound -------------------------------------------------------------------------------------------------- */

function SoundTab() {
  const { m, set } = useMixer(true);
  if (!m) return null;
  const row = (what: string, label: string, name: string, l: { volume: number; muted: boolean }, icon: ReactNode) => (
    <div key={what} className="flex items-center gap-1.5">
      <Pill label={`${label} volume`} name={name} icon={icon} value={Math.round(l.volume * 100)} dim={l.muted} onChange={(v) => set(what, { volume: v / 100, ...(l.muted && v > 0 ? { muted: false } : {}) })} />
      <button className={`icon-btn ${l.muted ? '!text-[#ff7b7d]' : ''}`} aria-label={l.muted ? `Unmute ${label}` : `Mute ${label}`} aria-pressed={l.muted} onClick={() => set(what, { muted: !l.muted })}>{l.muted ? <SpeakerSlash size={16} /> : <SpeakerHigh size={16} />}</button>
    </div>
  );
  if (!m.speakers && !m.mic) return <Bare>No speakers or microphone are connected.</Bare>;
  return (
    <div className="h-full space-y-1.5 overflow-auto">
      {m.speakers && row('speakers', 'Speakers', brief(m.outputs.find((x) => x.current)?.name ?? 'Speakers'), m.speakers, speakerIcon(m.speakers))}
      {m.mic && row('mic', 'Microphone', brief(m.inputs.find((x) => x.current)?.name ?? 'Microphone'), m.mic, micIcon(m.mic))}
      {m.programs.map((p) => row(p.key, p.name, p.name, p, <ProgramIcon path={p.key} size={18} />))}
    </div>
  );
}

/* Focus -------------------------------------------------------------------------------------------------- */

function TimerTab() {
  const s = focus.use();
  const cfg = useSettings().focus;
  const left = useLeft(s);
  const big = (on: boolean) => `icon-btn !size-10 ${on ? 'solid' : '!bg-fill2'}`;
  if (!s)
    return (
      <div className="flex h-full items-center gap-2">
        {modes.map((m) => <button key={m.id} className="btn !h-13 !min-w-0 !flex-1 !flex-col !gap-0 !rounded-2xl leading-tight" aria-label={`Start ${modeName(m.id)}, ${cfg[m.id]} minutes`} onClick={() => startFocus(m.id, cfg[m.id])}><span className="num text-[1.05rem] font-[500]">{cfg[m.id]}</span><span className="text-[0.72rem] text-dim">{m.name}</span></button>)}
      </div>
    );
  return (
    <div className="flex h-full items-center justify-between">
      <div><Dots text={duration(left)} height={32} /><div className="mt-2 text-[0.78rem] text-dim">{s.ends ? modeName(s.mode) : 'Paused'}, {Math.round(s.total_ms / 60_000)} minutes</div></div>
      <div className="flex gap-2">
        <button className={big(true)} aria-label={s.ends ? 'Pause session' : 'Resume session'} onClick={() => run('focus_toggle')}>{s.ends ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}</button>
        <button className={big(false)} aria-label="End session" onClick={() => run('focus_reset')}><Stop size={16} weight="fill" /></button>
      </div>
    </div>
  );
}

/* Today -------------------------------------------------------------------------------------------------- */

function TasksTab() {
  const tasks = useRecords<{ text: string; done: boolean }>('task');
  const plans = useRecords<Plan>('plan');
  if (!tasks.rows || !plans.rows) return null;
  const today = plans.rows.filter((p) => p.day === day()).sort(inOrder);
  const open = [...tasks.rows].sort((a, b) => Number(a.done) - Number(b.done));
  if (!today.length && !open.length) return <Bare action={<button className="btn" onClick={() => run('tool_open', { id: 'planner' })}>Plan something</button>}>Nothing to do today.</Bare>;
  const row = (id: string, text: string, done: boolean, flip: () => void, time?: string) => (
    <li key={id}>
      <button role="checkbox" aria-checked={done} className="flex h-8 w-full items-center gap-2.5 rounded-xl px-2 text-left hover:bg-fill" onClick={flip}>
        {done ? <CheckCircle size={19} weight="fill" /> : <Circle size={19} className="text-dim" />}
        <span className={`min-w-0 flex-1 truncate ${done ? 'text-faint line-through' : ''}`}>{text}</span>
        {time && <span className="num flex-none text-[0.76rem] text-dim">{time}</span>}
      </button>
    </li>
  );
  return (
    <ul className="-mx-1 h-full overflow-auto">
      {today.map((p) => row(p.id, p.text, !!p.done, () => plans.put({ ...p, done: !p.done }), p.start))}
      {open.map((t) => row(t.id, t.text, t.done, () => tasks.put({ ...t, done: !t.done })))}
    </ul>
  );
}

/* Clipboard ---------------------------------------------------------------------------------------------- */

function ClipTab() {
  const s = useSettings().clipboard;
  const all = clips.use();
  const [copied, copy] = useCopied();
  if (!s.enabled && !all?.length) return <Bare action={<button className="btn" onClick={() => patch({ clipboard: { enabled: true, paused: false } })}>Turn on</button>}>Remembers what you copy, on this PC only. Off until you turn it on.</Bare>;
  if (!all?.length) return <Bare>Copy something and it appears here.</Bare>;
  return (
    <ul className="h-full space-y-1 overflow-auto">
      {[...all].sort((a, b) => Number(b.pinned) - Number(a.pinned)).slice(0, 12).map((c) => (
        <li key={c.id}>
          <button className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left ${copied === c.id ? 'bg-ink text-tint' : 'bg-fill hover:bg-fill2'}`} aria-label={`Copy ${clipText(c).slice(0, 60)}`} onClick={() => copy(c)}>
            <FileText size={16} className="flex-none opacity-70" /><span className="min-w-0 flex-1 truncate">{copied === c.id ? 'Copied' : clipText(c)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* Files -------------------------------------------------------------------------------------------------- */

function FilesTab() {
  const { rows } = useRecords<{ path: string }>('shelf');
  const [list, setList] = useState<ShelfItem[] | null>(null);
  useEffect(() => void call<ShelfItem[]>('shelf_list').then(setList, report), [rows]);
  if (!list) return null;
  if (!list.length) return <Bare>Drop files on the notch to keep them at hand.</Bare>;
  return (
    <ul className="flex h-full gap-1.5 overflow-x-auto overflow-y-hidden">
      {list.map((i) => (
        <li key={i.id} className="flex-none">
          <button
            draggable={!i.missing}
            onDragStart={(e) => { e.preventDefault(); run('shelf_drag', { ids: [i.id] }); }}
            onClick={() => run('shelf_do', { kind: 'shelf', id: i.id, action: 'open' })}
            title={i.missing ? `${i.name} has been moved or deleted` : `${i.name}\nClick to open, or drag it out`}
            className={`flex h-full w-20 flex-col items-center gap-1 rounded-xl px-1 pt-2 hover:bg-fill ${i.missing ? 'opacity-45' : ''}`}
          >
            <span className="grid size-11 flex-none place-items-center"><Cover it={i} /></span>
            <span className="w-full truncate text-center text-[0.72rem]">{i.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* Games -------------------------------------------------------------------------------------------------- */

function GamesTab() {
  const all = useGames()?.filter((g) => !g.hidden);
  return (
    <div className="flex h-full gap-2.5 overflow-x-auto overflow-y-hidden px-0.5 py-1 [scrollbar-width:none]" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
      {all?.map((g) => <Poster key={g.id} g={g} className="h-full flex-none !rounded-xl" />)}
    </div>
  );
}

/* Everything else ---------------------------------------------------------------------------------------- */

function MoreTab() {
  const s = useSettings();
  const rec = recording.use();
  const [power, setPower] = useState<Power | null>(null);
  useEffect(() => void call<{ power: Power }>('quick_get').then((q) => setPower(q.power), report), []);
  useEvent<Power>('power:changed', setPower);
  const turbo = s.performance.power === 'on';
  const look = () => {
    const others = themes.filter((t) => t.id !== s.theme);
    applyTheme(others[Math.floor(Math.random() * others.length)]);
  };
  const filming = rec.state !== 'off';
  const all: { name: string; icon: ReactNode; on?: boolean; off?: boolean; title?: string; act: () => void }[] = [
    { name: filming ? 'Stop' : 'Record', title: filming ? 'Stop recording' : 'Record the screen', icon: filming ? <Stop size={24} weight="fill" className="text-[#ff5c61]" /> : <Record size={24} weight="fill" />, off: rec.state === 'starting' || rec.state === 'saving', act: () => (filming ? run('record_stop') : startRecording()) },
    { name: 'Feed cat', icon: <Heart size={24} weight="fill" />, off: !s.companion.enabled, act: () => feed(s.companion.food) },
    { name: 'New look', title: 'Another of the 18 looks', icon: <Palette size={24} />, act: look },
    { name: 'Turbo', title: power && !power.available ? 'This PC has no high performance plan' : 'Windows high performance plan', icon: <Lightning size={24} weight={turbo ? 'fill' : 'regular'} />, on: turbo, off: !power?.available, act: () => patch({ performance: { power: turbo ? 'off' : 'on' } }) },
    { name: 'Open', title: 'Open AURA', icon: <House size={24} />, act: () => run('settings_open', { page: 'general' }) },
  ];
  return (
    <div className="flex h-full gap-2">
      {all.map((a) => (
        <button key={a.name} title={a.title} aria-label={a.title ?? a.name} aria-pressed={a.on} disabled={a.off} onClick={a.act} className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-2xl text-[0.8rem] font-[450] transition-colors active:scale-97 disabled:opacity-40 ${a.on ? 'bg-ink text-tint' : 'bg-fill hover:bg-fill2'}`}>
          {a.icon}{a.name}
        </button>
      ))}
    </div>
  );
}
