import { useState } from 'react';
import { patch, spotify, spotifyDo, useSettings } from '../lib/store';
import { bind, Group, Line, Step } from './parts';

export const SPOTIFY_REDIRECT = 'http://127.0.0.1:8917/callback';
const STATE: Record<string, string> = { off: 'Off', 'needs-id': 'Needs your Client ID', 'sign-in': 'Not signed in', waiting: 'Waiting for you to approve it in your browser', ready: 'Connected' };

/** Playlists and the queue. Everything else about music works without this. */
export function SpotifyAccount() {
  const s = useSettings();
  const c = spotify.use();
  const b = bind('spotify', s);
  const [id, setId] = useState(s.spotify.clientId);
  const valid = /^[0-9a-z]{32}$/i.test(id.trim());
  const on = s.spotify.enabled;
  return (
    <>
      <Group title="Spotify account" note="Adds your playlists and what is up next, in the Spotify widget. Spotify only allows this for accounts with Premium. Everything above works without it.">
        {b.toggle('enabled', 'Connect to Spotify')}
        {on && (
          <Line name={c.status === 'ready' && c.name ? `Connected as ${c.name}` : STATE[c.status]} about={c.error ?? (c.status === 'ready' ? 'Add the Spotify widget under Widgets.' : undefined)}>
            {c.status === 'sign-in' && <button className="btn primary" onClick={() => spotifyDo('sign-in')}>Connect</button>}
            {c.status === 'waiting' && <button className="btn" onClick={() => spotifyDo('cancel')}>Cancel</button>}
            {c.status === 'ready' && <button className="btn" onClick={() => spotifyDo('sign-out')}>Sign out</button>}
          </Line>
        )}
      </Group>
      {on && (
        <Group title="Your Spotify application" note="Spotify asks everyone who uses its playlists this way to make an application of their own, once.">
          <ol className="py-1">
            <Step n={1}>Open <span className="select-text text-accent">developer.spotify.com/dashboard</span> in your browser, sign in and choose Create app. Any name and description work.</Step>
            <Step n={2}>As the redirect URI, add <span className="select-text text-accent">{SPOTIFY_REDIRECT}</span>, tick Web API, then save.</Step>
            <Step n={3}>Copy the Client ID from the app's page and paste it here. It is not a password. AURA never needs the client secret.</Step>
            <Step n={4}>Choose Connect above, then approve it in your browser.</Step>
          </ol>
          <Line name="Client ID" about={id && !valid ? 'This should be 32 letters and numbers.' : undefined}>
            <form className="flex w-92 gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) patch({ spotify: { clientId: id.trim() } }); }}>
              <input className="field num" aria-label="Client ID" placeholder="Client ID" spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
              <button className="btn" disabled={!valid || id.trim() === s.spotify.clientId}>Save</button>
            </form>
          </Line>
        </Group>
      )}
    </>
  );
}
