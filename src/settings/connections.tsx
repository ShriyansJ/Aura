import { useEffect, useState, type ReactNode } from 'react';
import { call, report, run } from '../lib/bridge';
import { useLyrics } from '../lib/lyrics';
import { access, appRules, discord, discordDo, media, patch, useSettings, type AppRule } from '../lib/store';
import { discordState } from '../ui/call';
import { Toggle } from '../ui/controls';
import { sourceName } from '../ui/music';
import { AppIcon } from '../ui/notes';
import { bind, Group, Line, MonitorPick } from './parts';

const LYRICS: Record<string, string> = { loading: 'Looking', synced: 'Synced lyrics found', plain: 'Found, but without timing', instrumental: 'Instrumental', none: 'None found', error: '' };

export function Music() {
  const s = useSettings();
  const t = media.use();
  const l = useLyrics(t);
  const b = bind('music', s);
  return (
    <>
      <Group title="Now playing" note="Read from Windows, so it works with Spotify, browsers and most players without signing in. Play, skip, seek, shuffle, repeat and volume use the same route.">
        <Line name={t ? t.title : 'Nothing is playing'} about={t ? `${t.artist}${t.artist && ', '}${sourceName(t.source)}` : 'Start a track in any player to test this.'} />
        {b.pick('source', 'Listen to', [{ id: 'auto', name: 'Whatever is playing' }, { id: 'spotify', name: 'Only Spotify' }])}
        {b.toggle('announce', 'Show a card when the track changes', 'Appears where notifications do.')}
      </Group>
      <Group title="Lyrics" note="From LRCLIB, a free public library. To find them, the title, artist, album and length of each track you play are sent there. Nothing about you is.">
        {b.toggle('lyrics', 'Find lyrics')}
        {s.music.lyrics && t && <Line name="This track" about={l.error ?? LYRICS[l.state]} />}
        {s.music.lyrics && <Line name="In the notch" about="The line being sung appears in the resting notch."><Toggle label="Lyrics in the notch" on={s.notch.showLyrics} onChange={(showLyrics) => patch({ notch: { showLyrics } })} /></Line>}
        {s.music.lyrics && b.slider('offset', 'Timing', -2000, 2000, 50, (n) => (n ? `${n > 0 ? '+' : ''}${(n / 1000).toFixed(2)} s` : 'Exact'), 0, 'Higher shows each line later.')}
      </Group>
      <Group title="Spotify account" note="Not built. Spotify only lets you connect a personal app if you have Premium, and it would add your playlists and queue. Everything above already works with the Spotify app."><></></Group>
    </>
  );
}

const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex gap-3 py-2"><span className="num grid size-5.5 flex-none place-items-center rounded-full bg-fill2 text-[0.74rem]">{n}</span><span className="max-w-[60ch]">{children}</span></li>
);

export function Discord() {
  const s = useSettings();
  const d = discord.use();
  const b = bind('discord', s);
  const [id, setId] = useState(s.discord.clientId);
  const valid = /^\d{15,22}$/.test(id.trim());
  const on = s.discord.enabled;
  return (
    <>
      <Group note="Shows your voice channel, who is in it and who is speaking, and lets you mute, deafen and leave. It talks to the Discord app on this PC, which needs your approval. A bot cannot see any of this, so there is none.">
        {b.toggle('enabled', 'Connect to Discord')}
        {on && (
          <Line name={d.status === 'ready' ? `Connected as ${d.user?.name ?? 'you'}` : d.error ?? discordState[d.status]} about={d.status === 'ready' ? (d.call ? `In ${d.call.name}${d.call.guild ? `, ${d.call.guild}` : ''}` : 'Not in a voice channel') : d.error && d.status !== 'needs-id' ? discordState[d.status] : undefined}>
            {d.status === 'sign-in' && <button className="btn primary" onClick={() => discordDo('sign-in')}>Connect</button>}
            {d.status === 'closed' && <button className="btn" onClick={() => discordDo('retry')}>Try again</button>}
            {d.status === 'ready' && <button className="btn" onClick={() => discordDo('sign-out')}>Sign out</button>}
          </Line>
        )}
      </Group>
      {on && (
        <Group title="Your Discord application" note="Discord only shares calls with applications it has approved, or with the person who made the application. So you make your own, once.">
          <ol className="py-1">
            <Step n={1}>Open <span className="select-text text-accent">discord.com/developers/applications</span> in your browser, sign in and choose New Application. Any name works.</Step>
            <Step n={2}>On its OAuth2 page, turn on Public Client and add the redirect <span className="select-text text-accent">http://127.0.0.1</span>, then save.</Step>
            <Step n={3}>Copy the Client ID from the same page and paste it here. It is not a password. AURA never needs the client secret.</Step>
            <Step n={4}>Choose Connect above, then approve it in Discord.</Step>
          </ol>
          <Line name="Application ID" about={id && !valid ? 'This should be a long number.' : undefined}>
            <form className="flex w-80 gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) patch({ discord: { clientId: id.trim() } }); }}>
              <input className="field num" aria-label="Application ID" inputMode="numeric" placeholder="Client ID" value={id} onChange={(e) => setId(e.target.value)} />
              <button className="btn" disabled={!valid || id.trim() === s.discord.clientId}>Save</button>
            </form>
          </Line>
        </Group>
      )}
      {on && (
        <Group title="Where it shows">
          <Line name="Call in the notch"><Toggle label="Call in the notch" on={s.notch.showDiscord} onChange={(showDiscord) => patch({ notch: { showDiscord } })} /></Line>
          <Line name="On the desktop" about="Add the Discord call widget under Widgets." />
          <Line name="Muting" about="Discord gives its voice settings back when AURA closes, so a mute made here ends with it. While AURA is muting, other tools such as Stream Deck may not be able to." />
        </Group>
      )}
    </>
  );
}

/** Access problems, shown above anything that depends on it. */
function Permission() {
  const a = access.use();
  const on = useSettings().notifications.enabled;
  if (!on || a === 'allowed' || a === 'unknown') return null;
  return (
    <Group>
      <Line name="Windows is not letting AURA read notifications" about="Turn on notification access, and allow desktop apps, then come back."><button className="btn primary" onClick={() => run('notify_settings', { page: 'access' })}>Open Windows settings</button></Line>
    </Group>
  );
}

const CHOICES = [['allow', 'Show'], ['preview', 'Text'], ['sound', 'Sound'], ['priority', 'Priority']] as const;
function Apps({ message }: { message?: boolean }) {
  const all = appRules.use();
  const list = message ? all.filter((a) => a.message) : all;
  const set = (a: AppRule, key: string, on: boolean) => {
    appRules.set(all.map((x) => (x.app === a.app ? { ...x, [key]: on } : x)));
    call('notify_app_set', { id: a.app, key, on }).catch(report);
  };
  if (!list.length) return <Group title="Apps"><Line name="None yet" about={message ? 'WhatsApp, Telegram and others are listed here after their first message.' : 'Apps are listed here after they send something.'} /></Group>;
  return (
    <Group title="Apps" note="Text off hides what was written and does not save it. Priority gets through focus sessions and stays until you dismiss it.">
      <div className="grid grid-cols-[1fr_repeat(4,4.2rem)] items-center border-none py-1 text-[0.76rem] text-dim"><span />{CHOICES.map(([k, n]) => <span key={k} className="text-center">{n}</span>)}</div>
      {list.map((a) => (
        <div key={a.app} className="grid min-h-12 grid-cols-[1fr_repeat(4,4.2rem)] items-center">
          <span className="flex min-w-0 items-center gap-3"><AppIcon icon={a.icon} name={a.name} size={24} /><span className="truncate">{a.name}</span></span>
          {CHOICES.map(([k, n]) => <span key={k} className={`grid place-items-center transition-opacity ${k !== 'allow' && !a.allow ? 'pointer-events-none opacity-35' : ''}`}><Toggle label={`${a.name}: ${n}`} on={a[k]} onChange={(on) => set(a, k, on)} /></span>)}
        </div>
      ))}
    </Group>
  );
}

const Source = () => {
  const s = useSettings();
  return <Line name="Read notifications from Windows" about="They are kept on this PC only, and never sent anywhere."><Toggle label="Read notifications from Windows" on={s.notifications.enabled} onChange={(enabled) => patch({ notifications: { enabled } })} /></Line>;
};

export function Messages() {
  const on = useSettings().notifications.enabled;
  return (
    <>
      <Group note="WhatsApp and Telegram have no supported way for another app to read your chats. AURA shows the messages they announce through Windows, so their desktop apps must be installed with notifications on. Opening one opens the app, not the exact chat, and Windows does not pass on profile pictures.">
        <Source />
        <Line name="On the desktop" about="Add the Messages widget under Widgets. It groups messages by person." />
      </Group>
      <Permission />
      {on && <Apps message />}
    </>
  );
}

export function Notifications() {
  const s = useSettings();
  const b = bind('notifications', s);
  const on = s.notifications.enabled;
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(false), 1500);
    return () => clearTimeout(t);
  }, [sent]);
  return (
    <>
      <Group><Source /></Group>
      <Permission />
      {on && (
        <>
          <Group title="Avoid seeing everything twice" note="Windows shows its own banners as well, and AURA does not change that for you. Turn on Do not disturb in Windows: notifications still arrive, silently, and AURA is the one that shows them.">
            <Line name="Windows notification settings"><button className="btn" onClick={() => run('notify_settings', { page: 'banners' })}>Open</button></Line>
          </Group>
          <Group title="Appearance">
            {b.pick('place', 'Show in', [{ id: 'corner', name: 'A corner' }, { id: 'notch', name: 'The notch' }])}
            {s.notifications.place === 'corner' && b.pick('corner', 'Corner', [{ id: 'top-left', name: 'Top left' }, { id: 'top-right', name: 'Top right' }, { id: 'bottom-left', name: 'Bottom left' }, { id: 'bottom-right', name: 'Bottom right' }])}
            {s.notifications.place === 'corner' && <MonitorPick module="notifications" />}
            {b.slider('seconds', 'Stays for', 2, 20, 1, (n) => `${n} s`)}
            {b.pick('sound', 'Sound', [{ id: 'none', name: 'None' }, { id: 'soft', name: 'Soft' }, { id: 'drop', name: 'Drop' }, { id: 'bell', name: 'Bell' }])}
            <Line name="Try it"><button className="btn" disabled={sent} onClick={() => { setSent(true); run('notify_test'); }}>Send a test</button></Line>
          </Group>
          <Group title="Privacy and quiet">
            {b.toggle('preview', 'Show what was written', 'Off hides the text for every app, and it is not saved.')}
            {b.toggle('quietFocus', 'Hold back during focus sessions', 'Only priority apps get through.')}
            {b.pick('keepDays', 'Keep history for', [{ id: 1, name: 'A day' }, { id: 7, name: 'A week' }, { id: 30, name: 'A month' }] as any)}
          </Group>
          <Apps />
        </>
      )}
    </>
  );
}
