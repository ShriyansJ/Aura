import { DiscordLogo } from '@phosphor-icons/react';
import { run } from '../lib/bridge';
import { discord, discordDo } from '../lib/store';
import { CallButtons, discordState, Face } from '../ui/call';
import { Empty, Head } from './parts';
import type { WidgetProps } from './registry';

export function Discord({ w }: WidgetProps) {
  const d = discord.use();
  const setup = d.status === 'off' || d.status === 'needs-id';
  return (
    <div className="flex h-full flex-col gap-2 p-3.5">
      <Head icon={DiscordLogo} title={d.call ? d.call.name : 'Discord'}>{d.call?.guild && <span className="truncate">{d.call.guild}</span>}</Head>
      {d.status !== 'ready' ? (
        <Empty>
          <p>{d.error ?? discordState[d.status]}</p>
          {setup && <button className="btn" onClick={() => run('settings_open', { page: 'discord' })}>Set up</button>}
          {d.status === 'sign-in' && <button className="btn" onClick={() => discordDo('sign-in')}>Connect</button>}
        </Empty>
      ) : (
        <>
          {d.call ? (
            <div className="grid min-h-0 flex-1 content-start gap-x-3 gap-y-1.5 overflow-auto py-0.5 pl-0.5" style={{ gridTemplateColumns: w > 300 ? '1fr 1fr' : '1fr' }}>
              {d.call.members.map((m) => (
                <div key={m.id} className="flex min-w-0 items-center gap-2.5">
                  <Face m={m} size={28} />
                  <span className={`truncate ${m.speaking ? '' : 'text-dim'}`}>{m.name}</span>
                </div>
              ))}
            </div>
          ) : (
            <Empty><p>Not in a voice channel</p></Empty>
          )}
          <div className="flex flex-none items-center gap-1 border-t border-line pt-2">
            <span className="min-w-0 flex-1 truncate text-[0.76rem] text-dim">{d.error ?? d.user?.name}</span>
            <CallButtons d={d} />
          </div>
        </>
      )}
    </div>
  );
}
