import { CalendarDots, Clipboard, GearSix, HardDrives, Images, MagicWand, MagnifyingGlass, PencilLine, Prohibit, SlidersHorizontal, SquaresFour, VideoCamera, type Icon } from '@phosphor-icons/react';

export interface Tool {
  id: string;
  name: string;
  about: string;
  icon: Icon;
  /** Top and bottom of its dock tile. */
  tile: [string, string];
}
export const tools: Tool[] = [
  { id: 'search', name: 'Search files', about: 'Finds files and folders by name as you type', icon: MagnifyingGlass, tile: ['#4aa3e8', '#2451a8'] },
  { id: 'clipboard', name: 'Clipboard', about: 'The last 24 things you copied, plus any you pin', icon: Clipboard, tile: ['#f0b45c', '#c2622e'] },
  { id: 'boards', name: 'Mood boards', about: 'Collect pictures from your PC and the web', icon: Images, tile: ['#f0809a', '#a83a72'] },
  { id: 'canvas', name: 'Canvas', about: 'Draw, write and place pictures without edges', icon: PencilLine, tile: ['#5fc9a4', '#1f7a74'] },
  { id: 'images', name: 'Image tools', about: 'Remove backgrounds and enlarge pictures, on this PC', icon: MagicWand, tile: ['#a78bf0', '#5a3bb0'] },
  { id: 'planner', name: 'Planner', about: 'Your week, with events, tasks and reminders', icon: CalendarDots, tile: ['#ef7f6a', '#b03a4a'] },
  { id: 'quick', name: 'Quick settings', about: 'Wi-Fi, brightness, and the volume of every program', icon: SlidersHorizontal, tile: ['#7f8fa8', '#3f4a63'] },
  { id: 'storage', name: 'Storage', about: 'What fills your drives, and cleaning up leftovers', icon: HardDrives, tile: ['#5bbcd0', '#24688f'] },
  { id: 'apps', name: 'Apps', about: 'Everything installed: open it, look it up, uninstall it', icon: SquaresFour, tile: ['#9ac46a', '#4a7d3a'] },
  { id: 'record', name: 'Screen recorder', about: 'Records a display with sound, to an MP4', icon: VideoCamera, tile: ['#f06a6a', '#a8283c'] },
  { id: 'block', name: 'Website blocking', about: 'Keeps distracting sites closed while you focus', icon: Prohibit, tile: ['#c9a06a', '#7a4f32'] },
];

/** A dock tile for one of AURA's own windows. */
export function Tile({ id }: { id: string }) {
  const t = tools.find((t) => t.id === id);
  const I = t?.icon ?? GearSix;
  const [a, b] = t?.tile ?? ['#8b8b9a', '#4a4a5a'];
  return (
    <span className="grid size-full place-items-center p-[6%]" aria-hidden>
      <span className="grid size-full place-items-center rounded-[24%] text-white" style={{ background: `linear-gradient(${a}, ${b})`, boxShadow: 'inset 0 1px 0 rgb(255 255 255 / .35)' }}>
        <I weight="fill" className="size-[58%]" />
      </span>
    </span>
  );
}
