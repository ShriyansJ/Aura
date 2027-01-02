import type { ComponentType } from 'react';
import { BatteryCharging, Bell, BookOpen, CalendarBlank, CalendarDots, ChatCircle, CheckCircle, Clipboard, Clock as ClockIcon, CloudSun, Cpu, DiscordLogo, Drop, GameController, HardDrive, Heart, HourglassMedium, ImageSquare, Moon as MoonIcon, MusicNote, MusicNotes, NotePencil, SpeakerHigh, SpotifyLogo, Stack, Timer, type Icon } from '@phosphor-icons/react';
import { Battery, System } from './system';
import { Calendar, Clock, Countdown, Moon } from './time';
import { Discord } from './discord';
import { Focus } from './focus';
import { Games } from './games';
import { Habits, Notes, Planner, Tasks, Water } from './lists';
import { Lyrics } from './lyrics';
import { Music, Photos } from './media';
import { ClipboardWidget, Reminders } from './memory';
import { Messages, Notifications } from './messages';
import { Reading, Shelf, StorageWidget, VolumeWidget } from './utility';
import { Spotify } from './spotify';
import { Weather } from './weather';

export interface WidgetProps {
  config: Record<string, any>;
  setConfig: (c: Record<string, any>) => void;
  w: number;
  h: number;
  /** False while another window covers the desktop, so the widget can stop its timers. */
  visible: boolean;
}
export interface WidgetDef {
  title: string;
  about: string;
  icon: Icon;
  view: ComponentType<WidgetProps>;
  size: [number, number];
  min: [number, number];
}

export const widgets: Record<string, WidgetDef> = {
  clock: { title: 'Clock', about: 'Time and date in eight styles', icon: ClockIcon, view: Clock, size: [300, 148], min: [180, 96] },
  weather: { title: 'Weather', about: 'Current conditions and the next few days', icon: CloudSun, view: Weather, size: [250, 148], min: [200, 120] },
  music: { title: 'Music', about: 'Controls whatever is playing on this PC', icon: MusicNote, view: Music, size: [330, 212], min: [250, 92] },
  lyrics: { title: 'Lyrics', about: 'Follows along with what is playing', icon: MusicNotes, view: Lyrics, size: [330, 200], min: [220, 110] },
  spotify: { title: 'Spotify', about: 'Your playlists and what is up next', icon: SpotifyLogo, view: Spotify, size: [300, 320], min: [230, 200] },
  games: { title: 'Games', about: 'Your installed games, one click to play', icon: GameController, view: Games, size: [330, 300], min: [180, 120] },
  messages: { title: 'Messages', about: 'WhatsApp, Telegram, Discord and others', icon: ChatCircle, view: Messages, size: [300, 250], min: [230, 130] },
  notifications: { title: 'Notifications', about: 'Everything your apps have sent', icon: Bell, view: Notifications, size: [300, 300], min: [230, 130] },
  discord: { title: 'Discord call', about: 'Who is in your voice channel, mute and leave', icon: DiscordLogo, view: Discord, size: [270, 220], min: [220, 150] },
  focus: { title: 'Focus timer', about: 'Pomodoro, breaks and custom sessions', icon: Timer, view: Focus, size: [220, 280], min: [180, 220] },
  tasks: { title: 'Tasks', about: 'A simple to-do list', icon: CheckCircle, view: Tasks, size: [270, 230], min: [200, 130] },
  habits: { title: 'Habits', about: 'Daily habits across the week', icon: Heart, view: Habits, size: [330, 240], min: [270, 130] },
  planner: { title: 'Week planner', about: 'Seven days with colour categories', icon: CalendarDots, view: Planner, size: [330, 290], min: [260, 200] },
  reminders: { title: 'Reminders', about: 'Type what and when, and a card appears in time', icon: Bell, view: Reminders, size: [280, 200], min: [210, 130] },
  clipboard: { title: 'Clipboard', about: 'What you copied, one click to copy again', icon: Clipboard, view: ClipboardWidget, size: [290, 240], min: [210, 130] },
  water: { title: 'Water', about: 'Glasses today against your goal', icon: Drop, view: Water, size: [210, 230], min: [170, 170] },
  countdown: { title: 'Countdown', about: 'Days until an event', icon: HourglassMedium, view: Countdown, size: [210, 118], min: [150, 96] },
  moon: { title: 'Moon', about: 'Phase, illumination and what comes next', icon: MoonIcon, view: Moon, size: [230, 104], min: [180, 84] },
  calendar: { title: 'Calendar', about: 'The month at a glance', icon: CalendarBlank, view: Calendar, size: [260, 270], min: [220, 230] },
  photos: { title: 'Photos', about: 'Your pictures as prints, a board or a slideshow', icon: ImageSquare, view: Photos, size: [280, 220], min: [140, 120] },
  notes: { title: 'Note', about: 'A page that saves as you type', icon: NotePencil, view: Notes, size: [250, 200], min: [150, 100] },
  system: { title: 'System', about: 'Processor, memory and disk', icon: Cpu, view: System, size: [250, 140], min: [200, 116] },
  volume: { title: 'Volume', about: 'Every program and the speakers, each with its own slider', icon: SpeakerHigh, view: VolumeWidget, size: [280, 250], min: [210, 120] },
  storage: { title: 'Storage', about: 'Space left on each drive', icon: HardDrive, view: StorageWidget, size: [270, 130], min: [200, 90] },
  shelf: { title: 'File shelf', about: 'Drop files here to keep them at hand', icon: Stack, view: Shelf, size: [300, 190], min: [180, 130] },
  reading: { title: 'Reading list', about: 'Pages saved for later', icon: BookOpen, view: Reading, size: [290, 230], min: [210, 140] },
  battery: { title: 'Battery', about: 'Charge level and state', icon: BatteryCharging, view: Battery, size: [170, 96], min: [140, 84] },
};
/** Widgets that draw their own surface instead of a glass panel. */
export const bare = (kind: string, config: Record<string, any>) => (kind === 'photos' && !['panel', 'board'].includes(config.style) && !!config.images?.length) || (kind === 'clock' && !!config.bare);
