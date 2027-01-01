import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppWindow, ArrowLeft, ArrowSquareOut, FolderOpen, MagnifyingGlass, Trash } from '@phosphor-icons/react';
import { call, report, run } from '../lib/bridge';
import { useRecords } from '../lib/store';
import { bytes, parseDay } from '../lib/time';
import { Segmented } from '../ui/controls';
import { Frame } from '../ui/Frame';
import { ProgramIcon } from '../ui/mixer';

export interface Program {
  id: string;
  name: string;
  publisher: string;
  version: string;
  size: number | null;
  installed: string | null;
  folder: string | null;
  icon: string | null;
  target: string | null;
  store: boolean;
  removable: boolean;
}
type Sort = 'name' | 'size' | 'date';
const order: Record<Sort, (a: Program, b: Program) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  size: (a, b) => (b.size ?? -1) - (a.size ?? -1),
  date: (a, b) => (b.installed ?? '').localeCompare(a.installed ?? ''),
};
const date = (d: string) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(parseDay(d));

function Detail({ p, sized }: { p: Program; sized: (n: number) => void }) {
  const [sure, setSure] = useState(false);
  const [sent, setSent] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => (setSure(false), setSent(false), setAdding(false)), [p.id]);
  const add = () => {
    setAdding(true);
    void call<number | null>('program_size', { id: p.id }).then((n) => n !== null && sized(n), report).finally(() => setAdding(false));
  };
  const rows: [string, string][] = [
    ['Publisher', p.publisher],
    ['Version', p.version],
    ['Installed', p.installed ? date(p.installed) : ''],
    ['From', p.store ? 'Microsoft Store or an app package' : 'Its own installer'],
  ];
  return (
    <aside className="flex w-72 flex-none flex-col gap-4 overflow-auto border-l border-line px-5 pb-6">
      <div className="pt-2"><ProgramIcon path={p.icon} size={56} none={AppWindow} /></div>
      <h2 className="display text-[1.25rem] leading-tight font-[300] [overflow-wrap:anywhere]">{p.name}</h2>
      <dl className="space-y-2.5">
        {rows.filter((r) => r[1]).map(([k, v]) => <div key={k}><dt className="text-[0.74rem] text-dim">{k}</dt><dd className="num [overflow-wrap:anywhere]">{v}</dd></div>)}
        <div><dt className="text-[0.74rem] text-dim">Size</dt><dd className="num">{p.size ? bytes(p.size) : p.folder ? <button className="underline" disabled={adding} onClick={add}>{adding ? 'Adding up its folder' : 'Add it up'}</button> : 'Not known'}</dd></div>
      </dl>
      <div className="mt-auto flex flex-col gap-2 pt-3">
        {p.target && <button className="btn primary" onClick={() => run('program_open', { id: p.id })}><ArrowSquareOut size={16} /> Open</button>}
        {p.folder && <button className="btn" onClick={() => run('program_folder', { id: p.id })}><FolderOpen size={16} /> Show its folder</button>}
        {p.removable && !sure && !sent && <button className="btn" onClick={() => setSure(true)}><Trash size={16} /> Uninstall</button>}
        {sure && (
          <div className="rounded-xl bg-fill p-3">
            <p className="mb-2.5">{p.store ? `Windows opens its list of apps, where you can remove ${p.name}.` : `This starts the uninstaller that came with ${p.name}.`}</p>
            <div className="flex gap-2"><button className="btn primary" onClick={() => (void call('program_uninstall', { id: p.id }).then(() => setSent(true), report), setSure(false))}>{p.store ? 'Open the list' : 'Start it'}</button><button className="btn" onClick={() => setSure(false)}>Cancel</button></div>
          </div>
        )}
        {sent && <p className="text-dim" role="status">{p.store ? 'Opened in Windows settings.' : 'Started. Follow its steps, then press Refresh. Anything it leaves behind shows up under Leftovers.'}</p>}
      </div>
    </aside>
  );
}

interface Removed {
  id: string;
  name: string;
  installed: boolean;
  places: { path: string; size: number; at: number }[];
}
/** What uninstalled programs left behind. Every folder is chosen by hand, and can be taken back out of the Recycle Bin. */
function Leftovers({ back }: { back: () => void }) {
  const { remove } = useRecords('removed');
  const [all, setAll] = useState<Removed[] | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => call<Removed[]>('leftovers_list').then(setAll, report), []);
  useEffect(() => void load(), []);
  const bin = (path: string) => {
    setSure(null);
    setBusy(path);
    void call('leftovers_bin', { path }).catch(report).then(load).finally(() => setBusy(null));
  };
  const gone = all?.filter((r) => !r.installed) ?? [];
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-none items-center gap-3 px-5 pb-3">
        <button className="btn" onClick={back}><ArrowLeft size={15} /> Apps</button>
        <p className="text-dim">Folders left by programs you uninstalled here. They can hold saved games and settings, so look before you remove one.</p>
      </div>
      <ul className="min-h-0 flex-1 space-y-2 overflow-auto px-5 pb-5">
        {!all && <li className="pt-10 text-center text-dim">Looking</li>}
        {all && !gone.length && <li className="mx-auto max-w-sm pt-10 text-center text-dim">Nothing yet. When you uninstall a program from this list, what it leaves behind shows up here.</li>}
        {gone.map((r) => (
          <li key={r.id} className="rounded-2xl bg-fill px-4 py-3">
            <div className="flex items-center gap-2"><h2 className="min-w-0 flex-1 truncate">{r.name}</h2><button className="btn" onClick={() => (remove(r.id), setAll((l) => l && l.filter((x) => x.id !== r.id)))}>{r.places.length ? 'Keep these' : 'Clear'}</button></div>
            {!r.places.length && <p className="text-[0.8rem] text-dim">It left no folders with its name.</p>}
            {r.places.map((p) => (
              <div key={p.path} className="mt-2 border-t border-line pt-2">
                <p className="[overflow-wrap:anywhere]">{p.path}</p>
                <div className="flex items-center gap-2 pt-1.5">
                  <span className="num min-w-0 flex-1 text-[0.78rem] text-dim">{bytes(p.size)}, last changed {new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(p.at)}</span>
                  {sure === p.path ? (
                    <><button className="btn primary" onClick={() => bin(p.path)}>Yes, move it</button><button className="btn" onClick={() => setSure(null)}>Cancel</button></>
                  ) : (
                    <><button className="btn" onClick={() => run('leftovers_reveal', { path: p.path })}><FolderOpen size={15} /> Show</button><button className="btn" disabled={busy !== null} onClick={() => setSure(p.path)}><Trash size={15} /> {busy === p.path ? 'Moving' : 'Move to Recycle Bin'}</button></>
                  )}
                </div>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Apps() {
  const [left, setLeft] = useState(false);
  const [all, setAll] = useState<Program[] | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [picked, pick] = useState<string | null>(null);
  const load = () => void call<Program[]>('programs_list').then(setAll, report);
  useEffect(load, []);
  const shown = useMemo(() => all?.filter((p) => `${p.name} ${p.publisher}`.toLowerCase().includes(q.toLowerCase())).sort(order[sort]) ?? [], [all, q, sort]);
  const now = all?.find((p) => p.id === picked);
  if (left) return <Frame title="Leftovers"><Leftovers back={() => setLeft(false)} /></Frame>;
  return (
    <Frame title="Apps">
      <div className="flex h-full">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-center gap-3 px-5 pb-3">
            <label className="relative min-w-0 flex-1"><MagnifyingGlass size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-dim" /><input autoFocus className="field !rounded-xl !py-2 !pl-8.5" aria-label="Search apps" placeholder={all ? `Search ${all.length} apps` : 'Search'} value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <Segmented label="Sort by" value={sort} options={[{ id: 'name', name: 'Name' }, { id: 'size', name: 'Size' }, { id: 'date', name: 'Newest' }]} onChange={setSort} />
          </div>
          <ul className="min-h-0 flex-1 overflow-auto px-3 pb-4" role="listbox" aria-label="Apps">
            {!all && <li className="pt-10 text-center text-dim">Reading the list</li>}
            {all && !shown.length && <li className="pt-10 text-center text-dim">No app matches.</li>}
            {shown.map((p) => (
              <li key={p.id} className="[contain-intrinsic-size:auto_3rem] [content-visibility:auto]">
                <button role="option" aria-selected={p.id === picked} className={`flex h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left ${p.id === picked ? 'bg-fill2' : 'hover:bg-fill'}`} onClick={() => pick(p.id === picked ? null : p.id)} onDoubleClick={() => p.target && run('program_open', { id: p.id })}>
                  <ProgramIcon path={p.icon} size={28} none={AppWindow} />
                  <span className="min-w-0 flex-1"><span className="block truncate">{p.name}</span><span className="block truncate text-[0.74rem] text-dim">{p.publisher}</span></span>
                  <span className="num flex-none text-[0.78rem] text-dim">{sort === 'date' ? p.installed && date(p.installed) : p.size ? bytes(p.size) : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-none items-center gap-2 border-t border-line px-5 py-2.5">
            <button className="btn" onClick={load}>Refresh</button>
            <button className="btn" onClick={() => run('windows_page', { page: 'startup' })}>Apps that start with Windows</button>
            <button className="btn ml-auto" onClick={() => setLeft(true)}>Leftovers</button>
          </div>
        </div>
        {now && <Detail p={now} sized={(size) => setAll((l) => l && l.map((x) => (x.id === now.id ? { ...x, size } : x)))} />}
      </div>
    </Frame>
  );
}
