import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Clipboard as ClipIcon, DotsThree, Pause, Play, PushPin, Trash, X } from '@phosphor-icons/react';
import { call, fileUrl, report, run } from '../lib/bridge';
import { clips, patch, useSettings, type Clip } from '../lib/store';
import { Frame, Start } from '../ui/Frame';
import { ago } from '../ui/notes';
import { useNow } from '../lib/time';

export function ClipStart({ small }: { small?: boolean }) {
  const go = <button className="btn primary" onClick={() => patch({ clipboard: { enabled: true, paused: false } })}>Turn on</button>;
  if (small) return <div className="grid h-full place-content-center justify-items-center gap-2.5 text-center text-dim"><p>Remembers what you copy. Off until you turn it on.</p>{go}</div>;
  return (
    <Start icon={<ClipIcon size={46} weight="duotone" />} title="Remember what you copy" action={go}>
      Keeps the last 24 texts and pictures, and any you pin. They stay on this PC, text is encrypted for your Windows account, and anything a password manager marks as private is skipped. Unless you choose otherwise, the list empties when AURA closes.
    </Start>
  );
}

export const clipText = (c: Clip) => (c.kind === 'image' ? `Picture, ${c.w} by ${c.h}` : c.text.trim());
export function useCopied() {
  const [id, set] = useState<number | null>(null);
  useEffect(() => {
    const t = setTimeout(() => set(null), 1300);
    return () => clearTimeout(t);
  }, [id]);
  return [id, (c: Clip) => void call('clip_copy', { id: c.id }).then(() => set(c.id), report)] as const;
}

export default function Clipboard() {
  const s = useSettings().clipboard;
  const all = clips.use();
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState<number | null>(null);
  const [sure, setSure] = useState(false);
  const [copied, copy] = useCopied();
  const now = useNow('minute').getTime();
  const box = useRef<HTMLInputElement>(null);
  const shown = all?.filter((c) => !q || `${clipText(c)} ${c.app}`.toLowerCase().includes(q.toLowerCase())) ?? [];
  const loose = all?.filter((c) => !c.pinned).length ?? 0;

  return (
    <Frame title="Clipboard">
      {!s.enabled && !all?.length ? (
        <ClipStart />
      ) : (
        <div className="flex h-full flex-col" onKeyDown={(e) => e.key === 'Escape' && (q ? setQ('') : void getCurrentWindow().close())} onPointerDown={(e) => !(e.target as HTMLElement).closest('[data-menu]') && setMenu(null)}>
          <div className="flex items-center gap-2 px-4 pb-3">
            <input ref={box} autoFocus className="field !rounded-xl !py-2" aria-label="Search the clipboard" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="icon-btn" aria-label={s.paused || !s.enabled ? 'Resume' : 'Pause'} title={s.paused || !s.enabled ? 'Start remembering again' : 'Stop remembering for now'} onClick={() => patch({ clipboard: { enabled: true, paused: s.enabled && !s.paused } })}>{s.paused || !s.enabled ? <Play size={17} weight="fill" /> : <Pause size={17} weight="fill" />}</button>
            <button className={sure ? 'btn primary' : 'icon-btn'} disabled={!loose} aria-label="Clear" title="Delete everything that is not pinned" onClick={() => (sure ? run('clip_clear', { pinned: false }) : undefined, setSure(!sure))} onBlur={() => setSure(false)}>{sure ? 'Delete all' : <Trash size={17} />}</button>
          </div>
          {(s.paused || !s.enabled) && <p className="mx-4 mb-3 rounded-lg bg-fill px-3 py-2 text-dim">Paused. New copies are not remembered.</p>}
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-auto px-4 pb-4">
            {!shown.length && <li className="pt-10 text-center text-dim">{q ? 'Nothing matches.' : 'Copy something and it appears here.'}</li>}
            {shown.map((c) => (
              <li key={c.id} className="group relative">
                <button className={`block w-full rounded-xl px-3.5 py-2.5 text-left transition-colors ${copied === c.id ? 'bg-accent text-(--on-accent)' : 'bg-fill hover:bg-fill2'}`} aria-label={`Copy ${clipText(c).slice(0, 60)}`} onClick={() => copy(c)}>
                  {c.kind === 'image' ? <img src={fileUrl(c.file!)} alt="" loading="lazy" draggable={false} className="max-h-40 max-w-full rounded-md" /> : <span className="line-clamp-4 pr-5 leading-snug [overflow-wrap:anywhere] whitespace-pre-wrap">{clipText(c)}</span>}
                  <span className={`num mt-1.5 flex gap-2 text-[0.7rem] ${copied === c.id ? '' : 'text-dim'}`}>{copied === c.id ? 'Copied' : <>{c.app && <span>{c.app}</span>}<span>{ago(c.at, now)}</span>{c.length > 300 && <span>{c.length.toLocaleString()} characters</span>}</>}</span>
                </button>
                <span data-menu className={`absolute top-1.5 right-1.5 flex rounded-full bg-tint/80 ${c.pinned || menu === c.id ? '' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'}`}>
                  <button className={`icon-btn sm ${c.pinned ? 'on' : ''}`} aria-label={c.pinned ? 'Unpin' : 'Pin'} aria-pressed={c.pinned} onClick={() => run('clip_pin', { id: c.id, on: !c.pinned })}><PushPin size={14} weight={c.pinned ? 'fill' : 'regular'} /></button>
                  <button className="icon-btn sm" aria-label="Delete" onClick={() => run('clip_delete', { id: c.id })}><X size={14} /></button>
                  {c.app && c.app !== 'AURA' && <button className="icon-btn sm" aria-label="More" aria-expanded={menu === c.id} onClick={() => setMenu(menu === c.id ? null : c.id)}><DotsThree size={16} weight="bold" /></button>}
                  {menu === c.id && (
                    <div className="menu rise absolute top-full right-0 z-10 mt-1 w-max rounded-xl bg-tint shadow-xl ring-1 shadow-black/40 ring-line">
                      <button onClick={() => { patch({ clipboard: { ignore: [...new Set([...s.ignore, c.app])] } } as any); run('clip_delete', { id: c.id }); setMenu(null); }}>Never save from {c.app}</button>
                    </div>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Frame>
  );
}
