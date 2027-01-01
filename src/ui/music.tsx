import { useEffect, useState } from 'react';
import { fileUrl } from '../lib/bridge';
import type { Track } from '../lib/store';

/** Playback position in ms. Players only report it now and then, so it is extrapolated between reports. */
export function usePosition(t: Track | null, active = true) {
  const at = () => (t ? Math.min(t.duration_ms || Infinity, t.position_ms + (t.playing ? Math.max(0, Date.now() - t.measured) : 0)) : 0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!t?.playing || !active) return;
    const i = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(i);
  }, [t, active]);
  return at();
}

export function Art({ track, className = '' }: { track: Track | null; className?: string }) {
  const src = track?.art ? fileUrl(track.art) : null;
  return (
    <div className={`relative flex-none overflow-hidden bg-fill2 ${className}`}>
      {src ? (
        <img key={src} src={src} alt="" className="size-full animate-[fade_.4s] object-cover" draggable={false} />
      ) : (
        <svg viewBox="0 0 40 40" className="size-full p-[28%] text-faint" aria-hidden>
          <path d="M14 30V9l18-4v20M14 30a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm18-5a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z" fill="none" stroke="currentColor" strokeWidth="3" />
        </svg>
      )}
    </div>
  );
}

/** Readable player name from a Windows app id such as "Spotify.exe" or "MSEdge". */
export const sourceName = (id: string) =>
  /spotify/i.test(id) ? 'Spotify' : /msedge/i.test(id) ? 'Edge' : /chrome/i.test(id) ? 'Chrome' : /firefox|308046B0AF4A39CB/i.test(id) ? 'Firefox' : /zunemusic/i.test(id) ? 'Media Player' : (id.split(/[\\/!]/).pop() ?? id).replace(/\.exe$/i, '');
