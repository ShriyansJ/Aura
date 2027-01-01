import { Microphone, MicrophoneSlash, PhoneDisconnect, SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react';
import { discordDo, type DiscordView, type Member } from '../lib/store';

/** Someone in the call. The ring shows they are speaking. */
export function Face({ m, size }: { m: Member; size: number }) {
  return (
    <span title={m.name} className="relative flex-none rounded-full transition-shadow duration-150" style={{ width: size, height: size, boxShadow: m.speaking ? '0 0 0 2.5px #43d17c' : 'none' }}>
      {m.avatar ? (
        <img src={`https://cdn.discordapp.com/avatars/${m.id}/${m.avatar}.png?size=64`} alt={m.name} draggable={false} className="size-full rounded-full object-cover" />
      ) : (
        <span className="grid size-full place-items-center rounded-full bg-accent font-[500] text-(--on-accent)" style={{ fontSize: size * 0.44 }}>{[...m.name][0]?.toUpperCase()}</span>
      )}
      {(m.mute || m.deaf) && (
        <span className="absolute -right-0.5 -bottom-0.5 grid place-items-center rounded-full bg-[#d83c3e] text-white" style={{ width: Math.max(11, size * 0.42), height: Math.max(11, size * 0.42) }}>
          {m.deaf ? <SpeakerSlash size={Math.max(8, size * 0.28)} weight="fill" /> : <MicrophoneSlash size={Math.max(8, size * 0.28)} weight="fill" />}
        </span>
      )}
    </span>
  );
}

export function CallButtons({ d, sm }: { d: DiscordView; sm?: boolean }) {
  const c = `icon-btn ${sm ? 'sm' : ''}`;
  const n = sm ? 15 : 18;
  const off = '!text-[#ff7b7d]';
  return (
    <>
      <button className={`${c} ${d.mute || d.deaf ? off : ''}`} aria-pressed={d.mute} aria-label={d.mute ? 'Unmute' : 'Mute'} title={d.mute ? 'Unmute' : 'Mute'} onClick={() => discordDo('mute')}>{d.mute || d.deaf ? <MicrophoneSlash size={n} weight="fill" /> : <Microphone size={n} weight="fill" />}</button>
      <button className={`${c} ${d.deaf ? off : ''}`} aria-pressed={d.deaf} aria-label={d.deaf ? 'Undeafen' : 'Deafen'} title={d.deaf ? 'Undeafen' : 'Deafen'} onClick={() => discordDo('deafen')}>{d.deaf ? <SpeakerSlash size={n} weight="fill" /> : <SpeakerHigh size={n} weight="fill" />}</button>
      {d.call && <button className={`${c} ${off}`} aria-label="Leave call" title="Leave call" onClick={() => discordDo('leave')}><PhoneDisconnect size={n} weight="fill" /></button>}
    </>
  );
}

/** Plain words for a connection that is not ready. */
export const discordState: Record<DiscordView['status'], string> = {
  off: 'Shows your voice channel, who is in it and who is speaking.',
  'needs-id': 'Needs the ID of a Discord application you create. It is free and takes a minute.',
  closed: 'Discord is not running.',
  connecting: 'Connecting to Discord',
  'sign-in': 'Ready to connect. Discord will ask you to approve it.',
  approve: 'Waiting for you to approve it in Discord.',
  ready: '',
};
