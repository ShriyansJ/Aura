import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { emit } from '@tauri-apps/api/event';
import { ArrowRight, Bell, BookOpen, Calculator, CheckCircle, Circle, File as FileIcon, Folder, GearSix, Globe, Images, MagnifyingGlass, Timer, WindowsLogo, X } from '@phosphor-icons/react';
import sheet from '../../shared/companions.json';
import { Tile, tools } from '../apps/tools';
import { call, report, run } from '../lib/bridge';
import { fits, sum, timer } from '../lib/find';
import { COLORS, readTime, reminderAt, type Plan } from '../lib/plan';
import { files, monitors, patch, putRecord, useRecords, useSettings } from '../lib/store';
import { clock, day, parseDay } from '../lib/time';
import { applyTheme } from '../theme/apply';
import { themes } from '../theme/theme';
import { Toggle } from '../ui/controls';
import { Sprite } from '../ui/Sprite';
import { startFocus } from '../widgets/focus';
import { widgets } from '../widgets/registry';
import { Thumb, useLibrary } from './gallery';
import { settingsIndex, windowsPages } from './index';
import { AppIcon } from './parts';
import { Cover, played, useGames } from '../ui/games';

export type Go = (page: string, line?: string, under?: string) => void;
interface Hit {
  key: string;
  title: string;
  about?: string;
  icon: ReactNode;
  score: number;
  act: () => void;
  /** An on/off setting, switched without leaving the results. */
  flip?: { on: boolean; set: (v: boolean) => void };
  /** Stays open after choosing it. */
  stay?: boolean;
}
interface Group {
  name: string;
  hits: Hit[];
}

let apps: Promise<{ title: string; target: string }[]> | null = null;
const date = (d: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(parseDay(d));
const best = (hits: Hit[], n: number) => hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, n);
const pic = 'size-8 flex-none overflow-hidden rounded-lg';

function useHits(q: string, pages: { id: string; name: string; place: string }[], go: Go): Group[] {
  const s = useSettings();
  const lib = useLibrary();
  const screen = monitors.use().find((m) => m.primary)?.key;
  const index = files.use();
  const tasks = useRecords<{ text: string; done: boolean }>('task');
  const plans = useRecords<Plan>('plan').rows;
  const boards = useRecords<{ name: string }>('board').rows;
  const links = useRecords<{ url: string; title: string }>('link').rows;
  const games = useGames();
  const [installed, setInstalled] = useState<{ title: string; target: string }[]>([]);
  useEffect(() => {
    apps ??= call<{ title: string; target: string }[]>('apps_list');
    let live = true;
    apps.then((l) => live && setInstalled(l), (e) => ((apps = null), report(e)));
    return () => void (live = false);
  }, []);
  const [found, setFound] = useState<{ id: number; name: string; folder: string; kind: string }[]>([]);
  const searching = q.length > 1 && index.state !== 'off';
  useEffect(() => {
    if (!searching) return setFound([]);
    let live = true;
    const t = setTimeout(() => void call<{ hits: typeof found; stale: boolean }>('files_find', { text: q, kind: 'all', sort: 'best' }).then((r) => live && !r.stale && setFound(r.hits.slice(0, 4)), () => {}), 160);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, searching]);

  return useMemo(() => {
    const pageName = (id: string) => pages.find((p) => p.id === id)!.name;
    const gear = <span className={`${pic} grid place-items-center bg-fill`}><GearSix size={17} /></span>;
    const small = (icon: ReactNode) => <span className={`${pic} grid place-items-center bg-fill`}>{icon}</span>;

    const now: Hit[] = [];
    const total = sum(q);
    if (total !== null) {
      const text = total.toLocaleString(undefined, { maximumFractionDigits: 10 });
      now.push({ key: 'sum', title: text, about: 'Choose it to copy', icon: small(<Calculator size={17} />), score: 99, act: () => void navigator.clipboard.writeText(String(total)).catch(report) });
    }
    const minutes = timer(q);
    if (minutes) now.push({ key: 'timer', title: `Start a timer for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`, about: 'Shows in the notch', icon: small(<Timer size={17} />), score: 99, act: () => startFocus('custom', minutes) });
    const when = minutes ? null : readTime(q.replace(/^remind me (to )?/i, ''), new Date());
    if (when?.text) {
      const c = clock(when.when, s.general.hour24);
      const key = day(when.when);
      now.push({ key: 'remind', title: `Remind me: ${when.text}`, about: `${key === day() ? 'Today' : date(key)} at ${c.h}:${c.m}${c.suffix && ` ${c.suffix}`}`, icon: small(<Bell size={17} />), score: 98, act: () => void putRecord('plan', reminderAt(when.text, when.when)) });
    }
    const todo = /^(?:add )?(?:task|todo|to do):? (\S.*)$/i.exec(q)?.[1];
    if (todo) now.push({ key: 'todo', title: `Add to my tasks: ${todo}`, icon: small(<CheckCircle size={17} />), score: 97, act: () => void putRecord('task', { text: todo, done: false }) });

    const settings = best([
      ...pages.map((p) => ({ key: `page-${p.id}`, title: p.name, about: p.place === p.name ? 'Settings' : `Settings, under ${p.place}`, icon: gear, score: fits(q, p.name, 'settings page'), act: () => go(p.id) })),
      ...settingsIndex.map((x) => {
        const [module, key] = x.flip?.split('.') ?? [];
        return {
          key: `${x.page}-${x.name}`,
          title: x.name,
          about: [pageName(x.page), x.about].filter(Boolean).join(': '),
          icon: gear,
          score: fits(q, x.name, `${x.words} ${pageName(x.page)}`),
          act: () => go(x.page, x.name, x.under),
          flip: x.flip ? { on: !!(s as any)[module][key], set: (v: boolean) => patch({ [module]: { [key]: v } }) } : undefined,
        };
      }),
    ], 6);
    const groups: Group[] = [
      { name: 'Do this', hits: now },
      { name: 'Settings', hits: settings },
      { name: 'Games', hits: best((games ?? []).map((g) => ({ key: g.id, title: g.title, about: g.running ? 'Go to the game' : `Play. ${played(g)}`, icon: <span className="h-9 w-8 flex-none overflow-hidden rounded-md"><Cover g={g} name={false} /></span>, score: fits(q, g.title, `${g.from} game play`) * (g.hidden ? 0.8 : 1), act: () => run('game_play', { id: g.id }) })), 4) },
      // Games are in the app list too, and one answer is enough.
      { name: 'Apps', hits: best(installed.filter((a) => !games?.some((g) => g.title === a.title)).map((a) => ({ key: a.target, title: a.title, about: 'Open', icon: <AppIcon target={a.target} className="size-8" />, score: fits(q, a.title, 'app open'), act: () => run('app_open', { target: a.target }) })), 5) },
      { name: 'Tools', hits: best(tools.map((t) => ({ key: t.id, title: t.name, about: t.about, icon: <span className="size-8 flex-none"><Tile id={t.id} /></span>, score: fits(q, t.name, `${t.about} tool open`), act: () => run('tool_open', { id: t.id }) })), 3) },
      { name: 'Looks', hits: best(themes.map((t) => ({ key: t.id, title: t.name, about: s.theme === t.id ? 'In use' : 'Use this look', icon: <Thumb id={t.wallpaper} className={pic} />, score: fits(q, t.name, 'look theme'), act: () => applyTheme(t), stay: true })), 4) },
      { name: 'Wallpapers', hits: best(lib.list.map((w) => ({ key: w.id, title: w.title, about: lib.current === w.id ? 'In use' : w.video ? 'Use this video wallpaper' : 'Use this wallpaper', icon: <Thumb id={w.id} className={pic} />, score: fits(q, w.title, `${w.tags.join(' ')} wallpaper background`), act: () => lib.set({ id: w.id }), stay: true })), 4) },
      { name: 'Cats', hits: best(sheet.characters.map((c) => ({ key: c.id, title: c.name, about: c.breed, icon: <span className={`${pic} grid place-items-end justify-center bg-fill`}><Sprite id={c.id} anim="sit" scale={1} /></span>, score: fits(q, c.name, `${c.breed} cat companion`), act: () => patch({ companion: { character: c.id, name: '', enabled: true } }), stay: true })), 3) },
      { name: 'Widgets', hits: best(Object.entries(widgets).map(([kind, d]) => ({ key: kind, title: d.title, about: 'Add to the desktop', icon: small(<d.icon size={18} weight="duotone" className="text-accent" />), score: fits(q, d.title, `${d.about} widget add`), act: () => void emit('widget:add', { kind, monitor: screen }) })), 3) },
      {
        name: 'Yours',
        hits: best([
          ...(tasks.rows ?? []).map((t) => ({ key: t.id, title: t.text, about: t.done ? 'Done' : 'Mark as done', icon: small(t.done ? <CheckCircle size={18} weight="fill" /> : <Circle size={18} />), score: fits(q, t.text, 'task todo'), act: () => void tasks.put({ ...t, done: !t.done }), stay: true })),
          ...(plans ?? []).map((p) => ({ key: p.id, title: p.text, about: date(p.day), icon: small(<i className="size-2.5 rounded-full" style={{ background: COLORS[p.color] }} />), score: fits(q, p.text, `plan event ${p.kind ?? ''} ${p.note ?? ''}`), act: () => run('tool_open', { id: 'planner', arg: { day: p.day } }) })),
          ...(boards ?? []).map((b) => ({ key: b.id, title: b.name, about: 'Mood board', icon: small(<Images size={17} />), score: fits(q, b.name, 'board mood'), act: () => run('tool_open', { id: 'boards', arg: { board: b.id } }) })),
          ...(links ?? []).map((l) => ({ key: l.id, title: l.title || l.url, about: 'Reading list', icon: small(<BookOpen size={17} />), score: fits(q, l.title, `${l.url.replace(/\W/g, ' ')} reading link`), act: () => run('link_open', { url: l.url }) })),
        ], 5),
      },
      { name: 'Windows settings', hits: best(windowsPages.map(([id, name, words]) => ({ key: id, title: name, about: 'Opens Windows', icon: small(<WindowsLogo size={17} weight="fill" />), score: fits(q, name, `${words} windows`) * 0.9, act: () => run('windows_page', { page: id }) })), 3) },
      { name: 'Files', hits: found.map((f) => ({ key: String(f.id), title: f.name, about: f.folder, icon: small(f.kind === 'folders' ? <Folder size={17} /> : <FileIcon size={17} />), score: 2, act: () => run('files_do', { id: f.id, action: 'open' }) })) },
    ].filter((g) => g.hits.length);
    // The group with the best answer comes first; the order above settles the rest.
    groups.sort((a, b) => b.hits[0].score - a.hits[0].score);
    const more: Hit[] = [];
    if (index.state === 'off' && q.length > 2) more.push({ key: 'index', title: 'Find files by name too', about: 'Needs a list of file names, which is off', icon: small(<FileIcon size={17} />), score: 1, act: () => go('tools', 'Index file names') });
    more.push({ key: 'web', title: `Search the web for “${q}”`, about: 'Opens Google in your browser', icon: small(<Globe size={17} />), score: 1, act: () => run('link_open', { url: `https://www.google.com/search?q=${encodeURIComponent(q)}` }) });
    return [...groups, { name: 'Elsewhere', hits: more }];
  }, [q, s, lib.list, lib.current, screen, index.state, tasks.rows, plans, boards, links, installed, found, games]);
}

function Results({ q, pages, go, close, keys }: { q: string; pages: { id: string; name: string; place: string }[]; go: Go; close: () => void; keys: React.RefObject<(k: string) => void> }) {
  const groups = useHits(q, pages, go);
  const flat = groups.flatMap((g) => g.hits);
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [q]);
  const list = useRef<HTMLDivElement>(null);
  const choose = (h?: Hit) => {
    if (!h) return;
    h.act();
    if (!h.stay) close();
  };
  const move = (i: number) => {
    setAt(i);
    requestAnimationFrame(() => list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }));
  };
  keys.current = (k) => {
    if (k === 'ArrowDown') move((at + 1) % flat.length);
    if (k === 'ArrowUp') move((at - 1 + flat.length) % flat.length);
    if (k === 'Enter') choose(flat[at]);
  };
  return (
    <div ref={list} id="found" role="listbox" aria-label="Results" className="max-h-[min(34rem,calc(100vh-8.5rem))] overflow-auto p-2">
      {groups.map((g) => (
        <Fragment key={g.name}>
          <div className="px-2.5 pt-2.5 pb-1 text-[0.74rem] text-dim first:pt-1">{g.name}</div>
          {g.hits.map((h) => {
            const i = flat.indexOf(h);
            return (
              <div key={h.key} className={`flex items-center rounded-xl pr-3 ${i === at ? 'bg-fill2' : ''}`} onPointerMove={() => i !== at && setAt(i)}>
                <button role="option" id={`found-${i}`} aria-selected={i === at} tabIndex={-1} onClick={() => choose(h)} className="flex min-w-0 flex-1 items-center gap-3 px-2 py-1.5 text-left">
                  {h.icon}
                  <span className="min-w-0 flex-1"><span className="block truncate">{h.title}</span>{h.about && <span className="block truncate text-[0.74rem] text-dim">{h.about}</span>}</span>
                  {i === at && !h.flip && <ArrowRight size={14} className="flex-none text-dim" />}
                </button>
                {h.flip && <Toggle label={h.title} on={h.flip.on} onChange={h.flip.set} />}
              </div>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

/** One box for settings, apps, looks, files, plans, sums and more. Typing anywhere in the window starts it. */
export function Find({ pages, go }: { pages: { id: string; name: string; place: string }[]; go: Go }) {
  const [text, setText] = useState('');
  const [on, setOn] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef<(k: string) => void>(() => {});
  const q = useDeferredValue(text.trim());
  const close = () => {
    setOn(false);
    setText('');
    input.current?.blur();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // A key combination being recorded is not a search.
      if (e.defaultPrevented) return;
      const busy = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
      const asked = e.ctrlKey && !e.altKey && /^[fk]$/i.test(e.key);
      if (asked) e.preventDefault();
      if (asked || (!busy && !e.ctrlKey && !e.altKey && !e.metaKey && /^[\p{L}\p{N}]$/u.test(e.key))) {
        setOn(true);
        input.current?.focus();
        if (asked) input.current?.select();
      }
    };
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOn(false);
    addEventListener('keydown', k);
    addEventListener('pointerdown', away);
    return () => {
      removeEventListener('keydown', k);
      removeEventListener('pointerdown', away);
    };
  }, []);
  const open = on && !!q;
  return (
    <div ref={box} role="search" className="pointer-events-auto relative ml-auto w-[min(20rem,34vw)]">
      <MagnifyingGlass size={15} className="pointer-events-none absolute top-2.5 left-3 z-10 text-dim" />
      <input
        ref={input}
        role="combobox"
        aria-label="Search everything"
        aria-expanded={open}
        aria-controls="found"
        autoComplete="off"
        spellCheck={false}
        placeholder="Search everything"
        title="Ctrl+F. Settings, apps, looks, files, plans, sums, timers"
        value={text}
        onFocus={() => setOn(true)}
        onChange={(e) => (setText(e.target.value), setOn(true))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return close();
          if (!open || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
          e.preventDefault();
          keys.current(e.key);
        }}
        className="h-9 w-full rounded-full bg-tint/45 backdrop-blur-xl pr-9 pl-9 ring-1 ring-line outline-none focus:ring-accent"
      />
      {text && <button className="icon-btn sm absolute top-1.25 right-1.5" aria-label="Clear search" onClick={() => { setText(''); input.current?.focus(); }}><X size={13} /></button>}
      {open && <div className="rise absolute top-11 right-0 w-[min(32rem,60vw)] overflow-hidden rounded-2xl bg-tint shadow-2xl ring-1 shadow-black/50 ring-line"><Results q={q} pages={pages} go={go} close={close} keys={keys} /></div>}
      {on && !text && (
        <div className="rise absolute top-11 right-0 w-[min(25rem,60vw)] rounded-2xl bg-tint p-4 shadow-2xl ring-1 shadow-black/50 ring-line">
          <div className="mb-2 text-dim">Settings, apps, looks, widgets, files and plans. Or try:</div>
          <div className="flex flex-wrap gap-1.5">{['rain', 'icon size', '18% of 240', 'timer 10', 'tea in 5 min'].map((t) => <button key={t} className="btn" onClick={() => { setText(t); input.current?.focus(); }}>{t}</button>)}</div>
        </div>
      )}
    </div>
  );
}
