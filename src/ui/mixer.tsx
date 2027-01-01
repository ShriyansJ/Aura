import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CaretDown, Check, Microphone, MicrophoneSlash, SpeakerHigh, SpeakerLow, SpeakerSlash, Waveform, type Icon } from '@phosphor-icons/react';
import { call, fileUrl, report, run } from '../lib/bridge';
import { Pill, Slider } from './controls';

export interface Level {
  volume: number;
  muted: boolean;
  peak: number;
}
interface Device {
  id: string;
  name: string;
  current: boolean;
}
export interface Mixer {
  outputs: Device[];
  inputs: Device[];
  speakers: Level | null;
  mic: Level | null;
  programs: (Level & { key: string; name: string })[];
}

/** Every volume, read a few times a second while `active`, and only then. */
export function useMixer(active: boolean) {
  const [m, setM] = useState<Mixer | null>(null);
  // What was just set here wins over a reading taken before it arrived.
  const held = useRef(new Map<string, { patch: Partial<Level>; until: number }>());
  const sent = useRef(new Map<string, { busy: boolean; next: Partial<Level> | null }>());
  const show = useCallback((v: Mixer) => {
    const fix = <T extends Level | null>(key: string, l: T): T => {
      const h = held.current.get(key);
      return l && h && h.until > Date.now() ? { ...l, ...h.patch } : l;
    };
    setM({ ...v, speakers: fix('speakers', v.speakers), mic: fix('mic', v.mic), programs: v.programs.map((p) => fix(p.key, p)) });
  }, []);
  const read = useCallback(() => call<Mixer>('mixer_get').then(show), [show]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    let t = 0;
    const go = () => void read().catch((e) => console.warn(e)).then(() => live && (t = window.setTimeout(go, 280)));
    go();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [active, read]);

  const set = useCallback((what: string, patch: Partial<Level>) => {
    held.current.set(what, { patch: { ...(held.current.get(what)?.until ?? 0) > Date.now() ? held.current.get(what)!.patch : {}, ...patch }, until: Date.now() + 900 });
    setM((v) => v && { ...v, speakers: what === 'speakers' && v.speakers ? { ...v.speakers, ...patch } : v.speakers, mic: what === 'mic' && v.mic ? { ...v.mic, ...patch } : v.mic, programs: v.programs.map((p) => (p.key === what ? { ...p, ...patch } : p)) });
    // One message at a time for each volume, always the newest.
    const q = sent.current.get(what) ?? { busy: false, next: null };
    sent.current.set(what, q);
    q.next = { ...q.next, ...patch };
    const go = async () => {
      if (q.busy) return;
      q.busy = true;
      while (q.next) {
        const n = q.next;
        q.next = null;
        await call('mixer_set', { what, volume: n.volume, muted: n.muted }).catch(report);
      }
      q.busy = false;
    };
    void go();
  }, []);
  const device = useCallback((id: string) => void call('mixer_device', { id }).then(read).catch(report), [read]);
  return { m, set, device };
}

/** A volume slider with the sound that is passing through it shown underneath. */
export function Volume({ label, level, set, icon }: { label: string; level: Level; set: (p: Partial<Level>) => void; icon: ReactNode }) {
  const n = Math.round(level.volume * 100);
  return (
    <div className="flex items-center gap-2">
      <button className={`icon-btn sm ${level.muted ? '!text-[#ff7b7d]' : ''}`} aria-label={level.muted ? `Unmute ${label}` : `Mute ${label}`} aria-pressed={level.muted} onClick={() => set({ muted: !level.muted })}>{icon}</button>
      <div className={`relative min-w-0 flex-1 transition-opacity ${level.muted ? 'opacity-45' : ''}`}>
        <Slider label={`${label} volume`} value={n} min={0} max={100} onChange={(v) => set({ volume: v / 100, ...(level.muted && v > 0 ? { muted: false } : {}) })} />
        <div className="pointer-events-none absolute inset-x-0 -bottom-0.5 h-0.5 overflow-hidden rounded-full"><i className="block h-full origin-left bg-accent/60 transition-transform duration-200 will-change-transform" style={{ transform: `scaleX(${level.muted ? 0 : Math.min(1, level.peak)})` }} /></div>
      </div>
      <span className="num w-7 flex-none text-right text-[0.76rem] text-dim">{n}</span>
    </div>
  );
}

/** "Headphones (High Definition Audio Device)" to "Headphones". */
export const brief = (device: string) => device.replace(/\s*\(.*\)\s*$/, '') || device;

/** The speakers or the microphone as one wide slider named after the device, opening into the other devices. */
export function Fader({ what, label, level, set, icon, list, pick }: { what: string; label: string; level: Level; set: (what: string, p: Partial<Level>) => void; icon: ReactNode; list: Device[]; pick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const now = list.find((d) => d.current)?.name ?? label;
  return (
    <div title={now}>
      <div className="flex items-center gap-1.5">
        <Pill label={`${label} volume`} name={brief(now)} icon={icon} dim={level.muted} value={Math.round(level.volume * 100)} onChange={(v) => set(what, { volume: v / 100, ...(level.muted && v > 0 ? { muted: false } : {}) })} />
        <button className={`icon-btn ${level.muted ? '!text-[#ff7b7d]' : ''}`} aria-label={level.muted ? `Unmute ${label}` : `Mute ${label}`} aria-pressed={level.muted} onClick={() => set(what, { muted: !level.muted })}>{level.muted ? <SpeakerSlash size={17} /> : <SpeakerHigh size={17} />}</button>
        {list.length > 1 && <button className="icon-btn -ml-1.5" aria-expanded={open} aria-label={`${label}: ${now}`} title="Choose another device" onClick={() => setOpen(!open)}><CaretDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} /></button>}
      </div>
      {open && (
        <ul className="rise panel mt-1.5 p-1" role="radiogroup" aria-label={label}>
          {list.map((d) => (
            <li key={d.id}>
              <button role="radio" aria-checked={d.current} className="flex w-full items-center gap-2 rounded-2xl px-3 py-1.5 text-left hover:bg-fill2" onClick={() => { pick(d.id); setOpen(false); }}>
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                {d.current && <Check size={14} weight="bold" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const icons = new Map<string, Promise<string>>();
export function ProgramIcon({ path, size = 20, none: None = Waveform }: { path: string | null; size?: number; none?: Icon }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    if (!path || path === 'system') return;
    let live = true;
    if (!icons.has(path)) icons.set(path, call<string>('icon_for', { target: path }).then(fileUrl));
    icons.get(path)!.then((u) => live && set(u), () => {});
    return () => void (live = false);
  }, [path]);
  return src ? <img src={src} alt="" draggable={false} loading="lazy" className="flex-none object-contain" style={{ width: size, height: size }} /> : <span className="grid flex-none place-items-center text-dim" style={{ width: size, height: size }}><None size={size * 0.85} /></span>;
}

export const speakerIcon = (l: Level) => (l.muted || l.volume === 0 ? <SpeakerSlash size={17} /> : l.volume < 0.4 ? <SpeakerLow size={17} /> : <SpeakerHigh size={17} />);

export function Programs({ m, set }: { m: Mixer; set: (what: string, p: Partial<Level>) => void }) {
  return (
    <ul className="space-y-2.5">
      {m.programs.map((p) => (
        <li key={p.key}>
          <div className="flex items-center gap-2 pl-0.5"><ProgramIcon path={p.key} /><span className="truncate">{p.name}</span></div>
          <Volume label={p.name} level={p} set={(x) => set(p.key, x)} icon={speakerIcon(p)} />
        </li>
      ))}
    </ul>
  );
}
export const micIcon = (l: Level) => (l.muted ? <MicrophoneSlash size={17} /> : <Microphone size={17} />);
export const soundPage = () => run('windows_page', { page: 'sound' });
