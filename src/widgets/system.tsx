import { useEffect, useState } from 'react';
import { BatteryCharging, BatteryHigh, BatteryLow, BatteryMedium, PlugsConnected } from '@phosphor-icons/react';
import { call, report } from '../lib/bridge';
import { Empty } from './parts';
import type { WidgetProps } from './registry';

interface Stats {
  cpu: number;
  mem_used: number;
  mem_total: number;
  disk_used: number;
  disk_total: number;
  battery: number | null;
  charging: boolean;
}
function useStats(active: boolean, ms: number) {
  const [s, set] = useState<Stats | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const go = () => void call<Stats>('system_stats').then((v) => live && set(v), report);
    go();
    const t = setInterval(go, ms);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [active, ms]);
  return s;
}
const gb = (n: number) => (n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : `${Math.round(n / 2 ** 30)} GB`);

export function System({ visible }: WidgetProps) {
  const s = useStats(visible, 2500);
  if (!s) return <Empty>Reading system</Empty>;
  const rows: [string, number, string][] = [
    ['Processor', s.cpu / 100, `${Math.round(s.cpu)}%`],
    ['Memory', s.mem_used / s.mem_total, `${gb(s.mem_used)} of ${gb(s.mem_total)}`],
    ['Disk', s.disk_used / s.disk_total, `${gb(s.disk_total - s.disk_used)} free`],
  ];
  return (
    <div className="flex h-full flex-col justify-evenly px-4 py-2.5">
      {rows.map(([name, v, text]) => (
        <div key={name}>
          <div className="num flex justify-between text-[0.78rem]"><span>{name}</span><span className="text-dim">{text}</span></div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fill2">
            <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${v * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Battery({ visible }: WidgetProps) {
  const s = useStats(visible, 30_000);
  if (!s) return <Empty>Reading battery</Empty>;
  if (s.battery === null)
    return (
      <Empty>
        <PlugsConnected size={26} weight="duotone" className="text-accent" />
        <span className="text-[0.76rem]">This PC has no battery</span>
      </Empty>
    );
  const I = s.charging ? BatteryCharging : s.battery > 65 ? BatteryHigh : s.battery > 25 ? BatteryMedium : BatteryLow;
  return (
    <div className="flex h-full items-center justify-center gap-3">
      <I size={38} weight="duotone" className="text-accent" />
      <div><div className="num text-[1.4rem] leading-none">{s.battery}%</div><div className="text-[0.74rem] text-dim">{s.charging ? 'Charging' : 'On battery'}</div></div>
    </div>
  );
}
