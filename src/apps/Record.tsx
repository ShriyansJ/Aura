import { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { FolderOpen, Play, Record as Dot, Stop, VideoCamera, X } from '@phosphor-icons/react';
import { call, fileUrl, report, run } from '../lib/bridge';
import { monitors, patch, recording, useRecords, useSettings } from '../lib/store';
import { bytes, duration, useRunning } from '../lib/time';
import { Segmented } from '../ui/controls';
import { Frame } from '../ui/Frame';
import { bind, Group, Line } from '../settings/parts';

interface Saved {
  path: string;
  at: number;
  seconds: number;
  size: number;
}
const two = (n: number) => String(n).padStart(2, '0');
const name = (d = new Date()) => `Recording ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
export const startRecording = (monitor?: string) => run('record_start', { monitor, name: name() });

function Shot({ id }: { id: string }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    void call<string>('shelf_picture', { kind: 'recording', id }).then((p) => live && set(fileUrl(p)), () => {});
    return () => void (live = false);
  }, [id]);
  return <span className="grid h-11 w-19 flex-none place-items-center overflow-hidden rounded-lg bg-fill">{src ? <img src={src} alt="" draggable={false} className="size-full object-cover" /> : <VideoCamera size={18} className="text-dim" />}</span>;
}

export default function Recorder() {
  const s = useSettings();
  const r = recording.use();
  const all = monitors.use();
  const b = bind('recording', s);
  const [where, setWhere] = useState<string>();
  const [on, setOn] = useState<string>();
  const ms = useRunning(r.since);
  const { rows, remove } = useRecords<Saved>('recording');
  const [list, setList] = useState<(Saved & { id: string })[]>([]);
  useEffect(() => void call<string>('record_folder').then(setWhere, () => setWhere(undefined)), [s.recording.folder]);
  // Asks again whenever one is added, leaving out files that have been deleted.
  useEffect(() => void call<(Saved & { id: string })[]>('record_list').then(setList, report), [rows]);
  const busy = r.state !== 'off';
  const display = on ?? all.find((m) => m.primary)?.id;
  return (
    <Frame title="Screen recorder">
      <div className="h-full overflow-auto px-6 pt-1 pb-6">
        <section className="mb-6 flex items-center gap-5 rounded-2xl bg-fill px-5 py-4">
          <button className={`grid size-16 flex-none place-items-center rounded-full transition-transform active:scale-95 disabled:opacity-50 ${r.state === 'recording' ? 'bg-[#e5484d] text-white' : 'bg-accent text-(--on-accent)'}`} aria-label={busy ? 'Stop recording' : 'Start recording'} disabled={r.state === 'starting' || r.state === 'saving'} onClick={() => (busy ? run('record_stop') : startRecording(display))}>
            {busy ? <Stop size={26} weight="fill" /> : <Dot size={34} weight="fill" />}
          </button>
          <div className="min-w-0 flex-1" role="status">
            <div className="display num text-[1.5rem] leading-tight font-[300]">{r.state === 'recording' ? duration(ms) : r.state === 'saving' ? 'Saving' : r.state === 'starting' ? 'Starting' : 'Ready to record'}</div>
            <div className="truncate text-dim">{busy ? r.display : where ? `Saves to ${where}` : 'Choose where recordings go first.'}</div>
          </div>
          {!busy && all.length > 1 && <Segmented label="Display" value={display ?? ''} options={all.map((m) => ({ id: m.id, name: m.name }))} onChange={setOn} />}
        </section>
        {list.length > 0 && (
          <section className="mb-6">
            <h3 className="mb-1 text-[0.95rem] font-[450]">Recordings</h3>
            <ul>
              {list.map((v) => (
                <li key={v.id} className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-fill">
                  <Shot id={v.id} />
                  <span className="min-w-0 flex-1"><span className="block truncate">{v.path.slice(v.path.lastIndexOf('\\') + 1).replace(/\.mp4$/, '')}</span><span className="num block text-[0.76rem] text-dim">{duration(v.seconds * 1000)}, {bytes(v.size)}</span></span>
                  <button className="icon-btn" aria-label="Play" onClick={() => run('shelf_do', { kind: 'recording', id: v.id, action: 'open' })}><Play size={17} weight="fill" /></button>
                  <button className="icon-btn" aria-label="Show in File Explorer" title="Show in File Explorer" onClick={() => run('shelf_do', { kind: 'recording', id: v.id, action: 'reveal' })}><FolderOpen size={17} /></button>
                  <button className="icon-btn" aria-label="Take off this list" title="Take off this list. The file stays." onClick={() => remove(v.id)}><X size={15} /></button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Group title="Settings">
          <Line name="Smoothness"><Segmented label="Smoothness" value={String(s.recording.fps)} options={[{ id: '30', name: '30 fps' }, { id: '60', name: '60 fps' }]} onChange={(v) => patch({ recording: { fps: Number(v) } })} /></Line>
          {b.pick('quality', 'Quality', [{ id: 'small', name: 'Small file' }, { id: 'good', name: 'Good' }, { id: 'best', name: 'Best' }])}
          {b.toggle('sound', 'Record sound', 'Everything the speakers play.')}
          {b.toggle('mic', 'Record the microphone')}
          {b.toggle('cursor', 'Show the pointer')}
          <Line name="Save to" about={where}><div className="flex flex-none gap-2">{s.recording.folder && <button className="btn" onClick={() => patch({ recording: { folder: null } })}>Videos folder</button>}<button className="btn" onClick={() => void open({ directory: true, defaultPath: where }).then((p) => p && patch({ recording: { folder: p } })).catch(report)}>Choose a folder</button></div></Line>
        </Group>
      </div>
    </Frame>
  );
}
