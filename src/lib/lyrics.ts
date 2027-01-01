import { useEffect, useState } from 'react';
import { call } from './bridge';
import { lineAt, parseLrc, type Line } from './lrc';
import { useSettings, type Track } from './store';

export interface Lyrics {
  state: 'off' | 'loading' | 'synced' | 'plain' | 'instrumental' | 'none' | 'error';
  lines: Line[];
  plain: string;
  error?: string;
}
const EMPTY: Lyrics = { state: 'loading', lines: [], plain: '' };

export function useLyrics(t: Track | null, active = true): Lyrics {
  const on = useSettings().music.lyrics;
  const key = t && t.title ? [t.title, t.artist, t.album, Math.round(t.duration_ms / 1000)].join('\n') : '';
  const [got, set] = useState<{ key: string; l: Lyrics } | null>(null);
  const wanted = active && on && key;
  const have = got?.key === key && got.l.state !== 'error';
  useEffect(() => {
    if (!wanted || have || !t) return;
    let live = true;
    // Players send the title before the length, so wait for the details to settle.
    const wait = setTimeout(() => {
      call<{ synced: string | null; plain: string | null; instrumental: boolean }>('lyrics_get', { title: t.title, artist: t.artist, album: t.album, seconds: t.duration_ms / 1000 }).then(
        (r) => {
          const lines = r.synced ? parseLrc(r.synced) : [];
          const state = lines.length ? 'synced' : r.instrumental ? 'instrumental' : r.plain ? 'plain' : 'none';
          if (live) set({ key, l: { state, lines, plain: r.plain ?? '' } });
        },
        (e) => live && set({ key, l: { ...EMPTY, state: 'error', error: String(e) } }),
      );
    }, 700);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [wanted, have, key]);
  if (!on) return { ...EMPTY, state: 'off' };
  return got?.key === key ? got.l : EMPTY;
}

/** The current line's index. Wakes exactly when the next line starts rather than polling. */
export function useLine(t: Track | null, lines: Line[], active = true) {
  const offset = useSettings().music.offset;
  const [i, set] = useState(-1);
  useEffect(() => {
    if (!t || !lines.length || !active) return;
    let h = 0;
    const step = () => {
      const ms = t.position_ms + (t.playing ? Math.max(0, Date.now() - t.measured) : 0) - offset;
      const now = lineAt(lines, ms);
      set(now);
      const next = lines[now + 1];
      if (t.playing && next) h = window.setTimeout(step, Math.min(next.at - ms + 10, 30_000));
    };
    step();
    return () => clearTimeout(h);
  }, [t, lines, active, offset]);
  return lines.length ? Math.min(i, lines.length - 1) : -1;
}
