import type { Paper } from '../theme/theme';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import defaults from '../../shared/defaults.json';
import { boot, call, on, report, run, type Monitor } from './bridge';

type Widen<T> = T extends null ? any : T extends boolean ? boolean : T extends number ? number : T extends string ? string : { [K in keyof T]: Widen<T[K]> };
export type Settings = Omit<Widen<typeof defaults>, 'monitors'> & { monitors: Record<string, any> };
export type Patch = { [K in keyof Settings]?: Settings[K] extends object ? Partial<Settings[K]> : Settings[K] };

/** A value owned by the Rust side: loaded once, then kept current by an event. */
export function remote<T>(initial: T, load?: () => Promise<T>, event?: string, map: (v: any) => T = (v) => v) {
  let value = initial;
  let started = false;
  const subs = new Set<() => void>();
  const set = (v: T) => {
    value = v;
    subs.forEach((f) => f());
  };
  const start = () => {
    if (started) return;
    started = true;
    let newer = false;
    if (event)
      on(event, (v) => {
        newer = true;
        set(map(v));
      });
    // An event that lands before the first load is more recent than it.
    load?.().then((v) => newer || set(v), report);
  };
  const subscribe = (f: () => void) => {
    start();
    subs.add(f);
    return () => void subs.delete(f);
  };
  return { get: () => value, set, start, subscribe, use: () => useSyncExternalStore(subscribe, () => value) };
}

export function merge<T>(base: T, patch: any): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const b = out[k];
    const nest = v && b && typeof v === 'object' && typeof b === 'object' && !Array.isArray(v) && !Array.isArray(b);
    out[k] = nest ? merge(b, v) : v;
  }
  return out;
}

export const settings = remote<Settings>(defaults as Settings, () => call('settings_get'), 'settings:changed');
export const useSettings = settings.use;

let queued: any = null;
/** Applies at once here and sends to Rust in small batches, so dragging a slider stays smooth. */
export function patch(p: Patch | Record<string, any>) {
  settings.set(merge(settings.get(), p));
  if (queued) {
    queued = merge(queued, p);
    return;
  }
  queued = p;
  setTimeout(() => void flush(), 60);
}
/** Sends waiting changes now. Resolves once they are saved. */
export async function flush() {
  const send = queued;
  queued = null;
  if (send) await call('settings_patch', { patch: send }).catch(report);
}

export function moduleFor<K extends keyof Settings>(s: Settings, module: K, monitor?: string): Settings[K] {
  const o = monitor && s.monitors[monitor]?.[module];
  return o ? merge(s[module], o) : s[module];
}

export const monitors = remote<Monitor[]>([], () => call('monitors_list'), 'monitors:changed');
/** This surface's monitor, updated when resolution, scaling or the taskbar change. */
export function useMonitor(): Monitor {
  const all = monitors.use();
  return all.find((m) => m.id === boot.monitor?.id) ?? boot.monitor ?? all[0];
}

export const wallpapers = remote<Record<string, { id: string; file: string; colours?: Paper }>>({}, () => call('wallpaper_current'), 'wallpaper:changed');
export const shell = remote<{ fullscreen: string | null; covered: string[] }>({ fullscreen: null, covered: [] }, () => call('shell_state'), 'shell:state');
export const editing = remote(false, () => call<boolean>('desktop_editing'), 'edit:changed');

export interface Track {
  source: string;
  title: string;
  artist: string;
  album: string;
  art: string | null;
  playing: boolean;
  position_ms: number;
  duration_ms: number;
  measured: number;
  shuffle: boolean | null;
  repeat: 'none' | 'track' | 'list' | null;
  can_next: boolean;
  can_previous: boolean;
  can_seek: boolean;
  can_shuffle: boolean;
  can_repeat: boolean;
}
export const media = remote<Track | null>(null, () => call('media_now'), 'media:changed');
export const control = (action: string, value?: number) => run('media_control', { action, value });

// Connections ----------------------------------------------------------------------------------------------

export interface Note {
  id: number;
  app: string;
  name: string;
  title: string;
  body: string;
  icon: string | null;
  message: boolean;
  at: number;
  read: boolean;
}
export interface Arrival extends Note {
  popup: boolean;
  priority: boolean;
}
export interface AppRule {
  app: string;
  name: string;
  icon: string | null;
  message: boolean;
  allow: boolean;
  preview: boolean;
  sound: boolean;
  priority: boolean;
}
export interface Clip {
  id: number;
  kind: 'text' | 'image';
  text: string;
  length: number;
  file: string | null;
  w: number;
  h: number;
  app: string;
  at: number;
  pinned: boolean;
}
/** A value kept in Rust that is fetched again whenever `event` says it changed. */
function fetched<T>(initial: T, cmd: string, event: string) {
  let hooked = false;
  // Listens only once something on this page uses it.
  const load = () => {
    if (!hooked) on(event, () => call<T>(cmd).then(t.set, report));
    hooked = true;
    return call<T>(cmd);
  };
  const t = remote<T>(initial, load);
  return t;
}
export const notes = fetched<Note[] | null>(null, 'notify_list', 'notify:changed');
export const appRules = fetched<AppRule[]>([], 'notify_apps', 'notify:apps');
export const clips = fetched<Clip[] | null>(null, 'clip_list', 'clip:changed');
export interface Game {
  id: string;
  title: string;
  from: 'Steam' | 'Epic' | 'Riot' | 'Roblox' | 'Added';
  /** Seconds since 1970. */
  last: number | null;
  minutes: number | null;
  /** The time was counted by AURA, so it starts from when AURA first saw the game. */
  counted: boolean;
  favourite: boolean;
  hidden: boolean;
  added: boolean;
  running: boolean;
}
export const games = fetched<Game[] | null>(null, 'games_list', 'games:changed');
export const files = remote<{ state: 'off' | 'building' | 'checking' | 'ready'; count: number }>({ state: 'off', count: 0 }, () => call('files_state'), 'files:state');
export const keysTaken = remote<string[]>([], () => call('hotkeys_taken'), 'hotkeys:taken');
/** The screen recorder, and the website block. */
export const recording = remote<{ state: 'off' | 'starting' | 'recording' | 'saving'; since: number; display: string }>({ state: 'off', since: 0, display: '' }, () => call('record_state'), 'record:changed');
export const blocked = remote<{ active: boolean; why: 'now' | 'focus' | 'schedule' | null; until: string | null; problem: string | null }>({ active: false, why: null, until: null, problem: null }, () => call('block_state'), 'block:changed');
export const access = remote<'unknown' | 'allowed' | 'denied' | 'unspecified' | 'unavailable'>('unknown', () => call('notify_access'), 'notify:access');

export interface Member {
  id: string;
  name: string;
  avatar: string | null;
  mute: boolean;
  deaf: boolean;
  speaking: boolean;
}
export interface DiscordView {
  status: 'off' | 'needs-id' | 'closed' | 'connecting' | 'sign-in' | 'approve' | 'ready';
  error: string | null;
  user: Member | null;
  call: { id: string; name: string; guild: string | null; members: Member[] } | null;
  mute: boolean;
  deaf: boolean;
}
export const discord = remote<DiscordView>({ status: 'off', error: null, user: null, call: null, mute: false, deaf: false }, () => call('discord_now'), 'discord:changed');
export interface SpotifyView {
  status: 'off' | 'needs-id' | 'sign-in' | 'waiting' | 'ready';
  error: string | null;
  name: string | null;
}
export const spotify = remote<SpotifyView>({ status: 'off', error: null, name: null }, () => call('spotify_now'), 'spotify:changed');
export const spotifyDo = (action: 'sign-in' | 'cancel' | 'sign-out') => run('spotify_do', { action });

export interface UpdateView {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'failed';
  version: string | null;
  notes: string | null;
  percent: number;
  error: string | null;
}
export const updates = remote<UpdateView>({ status: 'idle', version: null, notes: null, percent: 0, error: null }, () => call('updates_now'), 'updates:changed');
export const updatesDo = (action: 'check' | 'install') => run('updates_do', { action });
export const discordDo = (action: 'sign-in' | 'sign-out' | 'retry' | 'mute' | 'deafen' | 'leave') => run('discord_do', { action });

export interface Session {
  mode: 'work' | 'short' | 'long' | 'custom';
  total_ms: number;
  ends: number | null;
  left_ms: number;
  label: string;
}
export const focus = remote<Session | null>(null, () => call('focus_get'), 'focus:changed');

// Records --------------------------------------------------------------------------------------------------

export type Row<T> = T & { id: string };
const tables = new Map<string, ReturnType<typeof remote<Row<any>[] | null>>>();
function table(kind: string) {
  let t = tables.get(kind);
  if (!t) {
    const fetch = () => call<Row<any>[]>('records_list', { kind });
    t = remote<Row<any>[] | null>(null, fetch);
    const store = t;
    on<string>('records:changed', (k) => k === kind && fetch().then(store.set, report));
    tables.set(kind, t);
  }
  return t;
}

/** `null` until loaded, so callers can tell "empty" from "not yet known". */
export function useRecords<T>(kind: string) {
  const t = table(kind);
  const rows = t.use() as Row<T>[] | null;
  const put = useCallback((data: T & { id?: string }) => putRecord(kind, data), [kind]);
  const remove = useCallback(
    (id: string) => {
      t.set((t.get() ?? []).filter((r) => r.id !== id));
      run('record_delete', { kind, id });
    },
    [kind, t],
  );
  return { rows, put, remove };
}

export function putRecord(kind: string, data: any): string {
  const id = data.id ?? crypto.randomUUID();
  const t = table(kind);
  const row = { ...data, id };
  const list = t.get();
  if (list) t.set(list.some((r) => r.id === id) ? list.map((r) => (r.id === id ? row : r)) : [...list, row]);
  const { id: _, ...body } = row;
  run('record_put', { kind, id, data: body });
  return id;
}

/** Several at once, saved and announced together. */
export function putRecords(kind: string, rows: Row<any>[]) {
  const t = table(kind);
  const list = t.get();
  if (list) {
    const next = new Map(rows.map((r) => [r.id, r]));
    t.set([...list.map((r) => next.get(r.id) ?? r), ...rows.filter((r) => !list.some((o) => o.id === r.id))]);
  }
  return call('records_put', { kind, rows }).catch(report);
}

export interface LogRow {
  id: number;
  ref: string;
  day: string;
  value: number;
  at: number;
}
const logs = new Map<string, ReturnType<typeof remote<LogRow[]>>>();
export function useLog(kind: string, from: string, to: string) {
  const key = `${kind}|${from}|${to}`;
  let t = logs.get(key);
  if (!t) {
    const fetch = () => call<LogRow[]>('log_range', { kind, from, to });
    t = remote<LogRow[]>([], fetch);
    const store = t;
    on<string>('log:changed', (k) => k === kind && fetch().then(store.set, report));
    logs.set(key, t);
  }
  return t.use();
}
export const addLog = (kind: string, day: string, reference = '', value = 1) => run('log_add', { kind, reference, day, value });
export const removeLog = (kind: string, id: number) => run('log_remove', { kind, id });

/** Runs `f` for every value of an event while mounted. */
export function useEvent<T>(event: string, f: (v: T) => void) {
  useEffect(() => on<T>(event, f), [event, f]);
}
