import { useEffect, useRef } from 'react';
import { MusicNotes } from '@phosphor-icons/react';
import { useLine, useLyrics, type Lyrics as Found } from '../lib/lyrics';
import { control, media, patch } from '../lib/store';
import { Empty } from './parts';
import type { WidgetProps } from './registry';

const SAY: Record<Found['state'], string> = { off: '', loading: 'Looking for lyrics', synced: '', plain: '', instrumental: 'This one is instrumental', none: 'No lyrics found for this track', error: '' };

export function Lyrics({ h, visible }: WidgetProps) {
  const t = media.use();
  const l = useLyrics(t, visible);
  const i = useLine(t, l.lines, visible);
  const box = useRef<HTMLDivElement>(null);
  const touched = useRef(0);
  // Keeps the current line in the middle, except for a while after someone scrolls by hand.
  useEffect(() => {
    const el = box.current;
    const line = el?.children[Math.max(0, i)] as HTMLElement | undefined;
    if (!el || !line || Date.now() - touched.current < 5000) return;
    el.scrollTo({ top: line.offsetTop - (el.clientHeight - line.clientHeight) / 2, behavior: document.documentElement.dataset.still === 'true' ? 'instant' : 'smooth' });
  }, [i, h, l.lines]);

  if (l.state === 'off')
    return (
      <Empty>
        <MusicNotes size={26} weight="duotone" className="text-accent" />
        <p>Lyrics come from LRCLIB. The title, artist and length of what you play are sent there to find them.</p>
        <button className="btn" onClick={() => patch({ music: { lyrics: true } })}>Turn on lyrics</button>
      </Empty>
    );
  if (!t) return <Empty><p>Play something to see its lyrics</p></Empty>;
  if (l.state === 'plain')
    return (
      <div className="flex h-full flex-col p-4">
        <p className="mb-2 flex-none text-[0.72rem] text-faint">These lyrics have no timing, so they do not follow along.</p>
        <div className="min-h-0 flex-1 overflow-auto text-[0.9rem] leading-relaxed whitespace-pre-line text-dim">{l.plain}</div>
      </div>
    );
  if (l.state !== 'synced') return <Empty><p>{l.error ?? SAY[l.state]}</p></Empty>;
  const fade = 'linear-gradient(transparent, #000 22%, #000 78%, transparent)';
  return (
    <div
      ref={box}
      onWheel={() => (touched.current = Date.now())}
      className="relative h-full overflow-y-auto px-4 [scrollbar-width:none]"
      style={{ maskImage: fade, paddingBlock: h / 2.4 }}
    >
      {l.lines.map((x, k) => (
        <button
          key={k}
          data-now={k === i || undefined}
          disabled={!t.can_seek}
          onClick={() => {
            touched.current = 0;
            control('seek', x.at);
          }}
          className={`block w-full py-1 text-left text-[1.02rem] leading-snug transition-colors duration-300 ${k === i ? 'text-ink' : k < i ? 'text-[rgb(var(--text)/.42)]' : 'text-[rgb(var(--text)/.6)]'}`}
        >
          {x.text || (k === i ? '♪' : '\u00a0')}
        </button>
      ))}
    </div>
  );
}
