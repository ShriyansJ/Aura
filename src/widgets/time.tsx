import { useState } from 'react';
import { CalendarBlank, CaretLeft, CaretRight, HourglassMedium } from '@phosphor-icons/react';
import { useSettings } from '../lib/store';
import { addDays, clock, day, daysBetween, moonLight, moonName, moonPhase, nextPhase, parseDay, startOfWeek, useNow } from '../lib/time';
import { resolve, type ClockStyle } from '../theme/theme';
import { Head } from './parts';
import type { WidgetProps } from './registry';

const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(d);

// 5x7 glyphs, one string per row.
const DOTS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['01110', '10001', '00001', '00110', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ':': ['0', '0', '1', '0', '1', '0', '0'],
};
function Dots({ text, height }: { text: string; height: number }) {
  let x = 0;
  const cells: React.ReactNode[] = [];
  [...text].forEach((ch, i) => {
    const g = DOTS[ch] ?? DOTS[':'];
    g.forEach((row, y) => [...row].forEach((c, k) => cells.push(<circle key={`${i}-${y}-${k}`} cx={x + k + 0.5} cy={y + 0.5} r={0.43} className={c === '1' ? 'fill-accent' : 'fill-fill'} />)));
    x += g[0].length + 1;
  });
  return (
    <svg viewBox={`0 0 ${x - 1} 7`} style={{ height }} role="img" aria-label={text}>
      {cells}
    </svg>
  );
}

export const clockStyles: { id: ClockStyle; name: string }[] = [
  { id: 'thin', name: 'Thin' },
  { id: 'dots', name: 'Dot matrix' },
  { id: 'pixel', name: 'Pixel' },
  { id: 'serif', name: 'Serif' },
  { id: 'day', name: 'Weekday' },
  { id: 'wide', name: 'Wide' },
  { id: 'stack', name: 'Stacked' },
];

export function Clock({ config, w, h, visible }: WidgetProps) {
  const s = useSettings();
  const style: ClockStyle = config.style ?? resolve(s).clock;
  const now = useNow(config.seconds ? 'second' : 'minute', visible);
  const t = clock(now, config.hour24 ?? s.general.hour24);
  const time = config.seconds ? `${t.h}:${t.m}:${t.s}` : `${t.h}:${t.m}`;
  const chars = time.length;
  const date = fmt(now, { weekday: 'short', month: 'short', day: 'numeric' });
  const size = (k: number, room = 0.56) => Math.min(((w - 40) / chars) * k, h * room);
  const suffix = t.suffix && <span className="ml-1.5 text-[0.3em] tracking-normal text-dim">{t.suffix}</span>;

  if (style === 'stack')
    return (
      <div className="flex h-full items-center justify-center gap-4">
        <div className="num leading-[0.86] font-[640] tracking-tight" style={{ fontSize: Math.min(h * 0.42, w * 0.34) }}>
          <div>{t.h.padStart(2, '0')}</div>
          <div className="text-accent">{t.m}</div>
        </div>
        <div className="border-l border-line pl-4 leading-snug">
          <div className="text-[1.05rem] font-[450]">{fmt(now, { weekday: 'long' })}</div>
          <div className="text-dim">{fmt(now, { day: 'numeric', month: 'long' })}</div>
          {config.seconds ? <div className="num text-dim">{t.s}s</div> : t.suffix && <div className="text-dim">{t.suffix}</div>}
        </div>
      </div>
    );
  if (style === 'day') {
    const name = fmt(now, { weekday: 'long' }).toUpperCase();
    return (
      <div className="flex h-full flex-col items-center justify-center text-center">
        <div className="leading-none font-[250] whitespace-nowrap" style={{ fontSize: Math.min((w - 44) / (name.length * 0.98), h * 0.34), letterSpacing: '0.24em', marginRight: '-0.24em' }}>
          {name}
        </div>
        <div className="mt-2.5 text-[0.86rem] tracking-[0.14em] uppercase">{fmt(now, { day: '2-digit', month: 'long', year: 'numeric' })}</div>
        <div className="num mt-0.5 tracking-[0.14em] text-accent">
          {time} {t.suffix}
        </div>
      </div>
    );
  }
  const face = {
    thin: <span className="num font-[200] tracking-[-0.03em]" style={{ fontSize: size(1.62) }}>{time}{suffix}</span>,
    pixel: <span className="font-['Pixelify_Sans'] text-accent" style={{ fontSize: size(1.7) }}>{time}{suffix}</span>,
    serif: <span className="num font-['Fraunces_Variable'] font-[350] tracking-[-0.03em]" style={{ fontSize: size(1.62) }}>{time}{suffix}</span>,
    wide: <span className="num font-[550] tracking-[0.08em]" style={{ fontSize: size(1.28) }}>{time}{suffix}</span>,
    dots: <Dots text={time} height={Math.min(h * 0.44, (w - 40) / (chars === 8 ? 5.7 : chars === 4 ? 2.75 : 3.6))} />,
  }[style];
  return (
    <div className="flex h-full flex-col justify-center px-5 leading-none">
      {face}
      <div className="mt-2.5 flex items-baseline gap-2 text-[1.02rem]">
        {date}
        {style === 'dots' && t.suffix && <span className="text-dim">{t.suffix}</span>}
      </div>
    </div>
  );
}

export function MoonDisc({ phase, size }: { phase: number; size: number }) {
  // The lit part is bounded by the limb and by the terminator, an ellipse whose width follows the phase.
  const k = Math.cos(phase * 2 * Math.PI);
  const waxing = phase < 0.5;
  const limb = waxing ? 1 : 0;
  const bulge = k > 0 === waxing ? 0 : 1;
  return (
    <svg viewBox="-52 -52 104 104" width={size} height={size} className="flex-none" role="img" aria-label={moonName(phase)}>
      <defs>
        <radialGradient id="lit" cx="40%" cy="35%" r="75%">
          <stop offset="0" stopColor="#fffdf6" />
          <stop offset="1" stopColor="#cfc8c6" />
        </radialGradient>
        <clipPath id="part">
          <path d={`M0 -50A50 50 0 0 ${limb} 0 50A${Math.abs(k) * 50} 50 0 0 ${bulge} 0 -50Z`} />
        </clipPath>
      </defs>
      <circle r="50" className="fill-fill2" />
      <g clipPath="url(#part)">
        <circle r="50" fill="url(#lit)" />
        <g fill="#8d8890" opacity=".38">
          <ellipse cx="-16" cy="-18" rx="17" ry="13" />
          <ellipse cx="14" cy="-22" rx="10" ry="9" />
          <ellipse cx="20" cy="0" rx="12" ry="10" />
          <ellipse cx="-24" cy="8" rx="11" ry="16" />
          <circle cx="2" cy="26" r="6" />
          <circle cx="-8" cy="36" r="4" />
          <circle cx="28" cy="24" r="4" />
        </g>
      </g>
      <circle r="50" fill="none" stroke="rgb(var(--text) / .25)" />
    </svg>
  );
}

export function Moon({ w, h }: WidgetProps) {
  const now = useNow('minute');
  const p = moonPhase(now);
  const next = [
    { name: 'Full', d: nextPhase(now, 0.5) },
    { name: 'New', d: nextPhase(now, 0) },
  ].sort((a, b) => a.d.getTime() - b.d.getTime());
  return (
    <div className="flex h-full items-center gap-4 px-4">
      <MoonDisc phase={p} size={Math.min(h - 32, 84)} />
      <div className="min-w-0">
        <div className="text-[0.95rem] font-[420]">{moonName(p)}</div>
        <div className="text-[1.15rem] leading-tight text-accent">{Math.round(moonLight(p) * 100)}%</div>
        {h > 96 && <div className="mt-0.5 truncate text-[0.72rem] text-dim">{next.slice(0, w < 255 ? 1 : 2).map((n) => `${n.name} ${fmt(n.d, { day: 'numeric', month: 'short' })}`).join(', ')}</div>}
      </div>
    </div>
  );
}

export function Countdown({ config, h }: WidgetProps) {
  const now = useNow('minute');
  const target = config.date ? parseDay(config.date) : new Date(now.getFullYear() + 1, 0, 1);
  const n = daysBetween(now, target);
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={HourglassMedium} title={config.date ? config.title || 'Countdown' : "New Year's Day"} />
      <div className="flex flex-1 flex-col items-center justify-center leading-none">
        <div className="display text-accent" style={{ fontSize: Math.min(h * 0.3, 54) }}>
          {n === 0 ? 'Today' : `${Math.abs(n)} ${Math.abs(n) === 1 ? 'day' : 'days'}`}
        </div>
        <div className="mt-2 text-[0.75rem] text-dim">
          {n < 0 ? 'since ' : ''}
          {fmt(target, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}
        </div>
      </div>
    </div>
  );
}

export function Calendar(_: WidgetProps) {
  const now = useNow('minute');
  const [off, setOff] = useState(0);
  const first = new Date(now.getFullYear(), now.getMonth() + off, 1);
  const from = startOfWeek(first);
  const weeks = Math.ceil((daysBetween(from, new Date(first.getFullYear(), first.getMonth() + 1, 0)) + 1) / 7);
  return (
    <div className="flex h-full flex-col px-4 py-3">
      <Head icon={CalendarBlank} title={fmt(first, { month: 'long', year: 'numeric' })}>
        <button className="icon-btn sm" aria-label="Previous month" onClick={() => setOff(off - 1)}><CaretLeft /></button>
        <button className="icon-btn sm" aria-label="Next month" onClick={() => setOff(off + 1)}><CaretRight /></button>
      </Head>
      <div className="num mt-1 grid flex-1 grid-cols-7 place-items-center text-[0.8rem]">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="text-[0.7rem] text-faint">{fmt(addDays(from, i), { weekday: 'narrow' })}</div>
        ))}
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const d = addDays(from, i);
          const today = day(d) === day(now);
          return (
            <div key={i} className={`grid size-7 place-items-center rounded-full ${today ? 'bg-accent font-[500] text-(--on-accent)' : d.getMonth() === first.getMonth() ? '' : 'opacity-35'}`}>
              {d.getDate()}
            </div>
          );
        })}
      </div>
    </div>
  );
}
