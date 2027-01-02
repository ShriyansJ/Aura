import { useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { X } from '@phosphor-icons/react';
import { tools } from '../apps/tools';
import { call, report, run } from '../lib/bridge';
import { files, keysTaken, patch, useSettings } from '../lib/store';
import { bind, Group, Line } from './parts';

/** Records the next key combination pressed. */
function KeyPick({ id, value }: { id: string; value: string }) {
  const [on, setOn] = useState(false);
  const set = (v: string) => {
    patch({ hotkeys: { [id]: v } });
    setOn(false);
  };
  return (
    <div className="flex items-center gap-1">
      <button
        className={`btn num min-w-32 ${on ? 'primary' : ''}`}
        onClick={() => setOn(!on)}
        onBlur={() => setOn(false)}
        onKeyDown={(e) => {
          if (!on) return;
          e.preventDefault();
          if (e.key === 'Escape') return setOn(false);
          const k = e.code === 'Space' ? 'Space' : e.code.replace(/^(Key|Digit)/, '');
          const mods = [e.metaKey && 'Win', e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
          // Shift alone would fire while typing.
          if (/^([A-Z0-9]|F\d{1,2}|Space)$/.test(k) && mods.some((m) => m !== 'Shift')) set([...mods, k].join('+'));
        }}
      >
        {on ? 'Press keys' : value || 'No keys'}
      </button>
      <button className="icon-btn sm" style={{ visibility: value ? 'visible' : 'hidden' }} aria-label="Remove keys" onClick={() => set('')}><X size={13} /></button>
    </div>
  );
}

export function Tools() {
  const s = useSettings();
  const taken = keysTaken.use();
  const index = files.use();
  const clip = bind('clipboard', s);
  const file = bind('files', s);
  const pinned = (id: string) => s.dock.items?.some((i: any) => i.kind === 'aura' && i.target === id);
  return (
    <>
      <Group title="Tools and hotkeys" note="Each opens in its own window. Keys work from any app, and are given back while a game fills the screen.">
        {tools.map((t) => (
          <Line key={t.id} icon={t.icon} name={t.name} about={taken.includes(t.id) ? `${(s.hotkeys as any)[t.id]} is already used by another program, so choose other keys.` : t.about}>
            <div className="flex flex-none items-center gap-2">
              <KeyPick id={t.id} value={(s.hotkeys as any)[t.id]} />
              <button className="btn" disabled={pinned(t.id)} onClick={() => run('dock_pin', { target: t.id, title: t.name })}>{pinned(t.id) ? 'In dock' : 'Add to dock'}</button>
              <button className="btn primary" onClick={() => run('tool_open', { id: t.id })}>Open</button>
            </div>
          </Line>
        ))}
      </Group>
      <Group title="Clipboard history" note="Stays on this PC, and text is encrypted for your Windows account. Anything a password manager marks as private is never saved.">
        {clip.toggle('enabled', 'Remember what I copy')}
        {clip.toggle('images', 'Remember pictures')}
        {clip.toggle('keep', 'Keep after AURA closes', 'Off means only pinned items survive a restart.')}
        <Line name="Apps never saved" about={s.clipboard.ignore.length ? undefined : 'Add one from the menu beside an item in the clipboard window.'}>
          <div className="flex flex-wrap justify-end gap-1.5">{s.clipboard.ignore.map((a: string) => <button key={a} className="btn" aria-label={`Save from ${a} again`} onClick={() => patch({ clipboard: { ignore: s.clipboard.ignore.filter((x: string) => x !== a) } } as any)}>{a} <X size={12} /></button>)}</div>
        </Line>
      </Group>
      <Group title="File search" note={`Keeps a list of file names, sizes and dates on this PC. Contents are not read.${index.state === 'ready' ? ` ${index.count.toLocaleString()} names so far.` : ''}`}>
        {file.toggle('enabled', 'Index file names', 'Builds once in the background, then follows changes.')}
        {file.toggle('system', 'Include Windows and app data', 'Adds folders that programs keep for themselves. The list grows a lot.')}
        <Line name="Folders left out">
          <div className="flex flex-wrap justify-end gap-1.5">
            {s.files.skip.map((a: string) => <button key={a} className="btn max-w-72" title={a} aria-label={`Include ${a} again`} onClick={() => patch({ files: { skip: s.files.skip.filter((x: string) => x !== a) } } as any)}><span className="truncate">{a}</span> <X size={12} /></button>)}
            <button className="btn" onClick={() => void open({ directory: true }).then((p) => p && patch({ files: { skip: [...new Set([...s.files.skip, p])] } } as any)).catch(report)}>Choose a folder</button>
          </div>
        </Line>
        <Line name="Delete the list" about="Turns search off and removes the index. Your files are not touched."><button className="btn" onClick={() => void call('files_forget').catch(report)}>Delete</button></Line>
      </Group>
    </>
  );
}
