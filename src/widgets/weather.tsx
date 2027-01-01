import { useEffect, useState } from 'react';
import { Cloud, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, MapPin, Moon, Sun, Wind, type Icon } from '@phosphor-icons/react';
import { patch, useSettings } from '../lib/store';
import { Empty } from './parts';
import type { WidgetProps } from './registry';

interface Report {
  at: number;
  key: string;
  temp: number;
  feels: number;
  wind: number;
  code: number;
  isDay: boolean;
  days: { date: string; code: number; hi: number; lo: number }[];
}

// WMO weather codes.
function describe(code: number, isDay = true): [string, Icon] {
  if (code === 0) return ['Clear', isDay ? Sun : Moon];
  if (code <= 2) return ['Partly cloudy', isDay ? CloudSun : CloudMoon];
  if (code === 3) return ['Overcast', Cloud];
  if (code <= 48) return ['Fog', CloudFog];
  if (code <= 57) return ['Drizzle', CloudRain];
  if (code <= 67) return ['Rain', CloudRain];
  if (code <= 77) return ['Snow', CloudSnow];
  if (code <= 82) return ['Showers', CloudRain];
  if (code <= 86) return ['Snow showers', CloudSnow];
  return ['Thunderstorm', CloudLightning];
}

const FRESH = 20 * 60_000;
async function fetchReport(lat: number, lon: number, f: boolean, key: string): Promise<Report> {
  const q = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lon.toFixed(2), timezone: 'auto', forecast_days: '5',
    current: 'temperature_2m,apparent_temperature,is_day,weather_code,wind_speed_10m', daily: 'weather_code,temperature_2m_max,temperature_2m_min',
    temperature_unit: f ? 'fahrenheit' : 'celsius', wind_speed_unit: f ? 'mph' : 'kmh',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!r.ok) throw new Error(`Weather service replied ${r.status}`);
  const j = await r.json();
  return {
    at: Date.now(), key, temp: j.current.temperature_2m, feels: j.current.apparent_temperature, wind: j.current.wind_speed_10m, code: j.current.weather_code, isDay: !!j.current.is_day,
    days: j.daily.time.map((date: string, i: number) => ({ date, code: j.daily.weather_code[i], hi: j.daily.temperature_2m_max[i], lo: j.daily.temperature_2m_min[i] })),
  };
}

export function useWeather(active = true) {
  const { lat, lon, fahrenheit } = useSettings().weather;
  const key = `${lat},${lon},${fahrenheit}`;
  const [data, set] = useState<Report | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('weather') ?? 'null');
    } catch {
      return null;
    }
  });
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (lat == null || !active) return;
    let live = true;
    let timer = 0;
    const go = async () => {
      const age = data?.key === key ? Date.now() - data.at : Infinity;
      if (age < FRESH) return void (timer = window.setTimeout(go, FRESH - age));
      try {
        const r = await fetchReport(lat, lon, fahrenheit, key);
        if (!live) return;
        localStorage.setItem('weather', JSON.stringify(r));
        set(r);
        fail(false);
      } catch {
        if (!live) return;
        fail(true);
        timer = window.setTimeout(go, 5 * 60_000);
      }
    };
    void go();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, active, data]);
  return { data: data?.key === key ? data : null, failed };
}

interface Place {
  id: number;
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
}
export function PlacePicker({ hint }: { hint?: string }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Place[] | null>(null);
  const [error, setError] = useState('');
  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=5&name=${encodeURIComponent(q.trim())}`);
      setHits((await r.json()).results ?? []);
      setError('');
    } catch {
      setError('Could not reach the weather service.');
    }
  };
  return (
    <div className="w-full text-left">
      {hint && !hits?.length && <p className="mb-2 text-center">{hint}</p>}
      <form onSubmit={search}>
        <input className="field" aria-label="City" placeholder="Type a city, then Enter" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {error && <p className="mt-1 text-[0.75rem] text-dim">{error}</p>}
      {hits?.length === 0 && <p className="mt-1 text-[0.75rem] text-dim">No city found. Check the spelling.</p>}
      <div className="menu max-h-24 overflow-auto">
        {hits?.map((p) => (
          <button
            key={p.id}
            onClick={() => {
              patch({ weather: { place: p.name, lat: p.latitude, lon: p.longitude } });
              setHits(null);
              setQ('');
            }}
          >
            <span className="truncate">{[p.name, p.admin1, p.country].filter(Boolean).join(', ')}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Weather({ h, visible }: WidgetProps) {
  const w = useSettings().weather;
  const { data, failed } = useWeather(visible);
  if (w.lat == null)
    return (
      <div className="flex h-full flex-col p-3">
        <Empty>
          <PlacePicker hint="Choose a city to see its weather." />
        </Empty>
      </div>
    );
  if (!data) return <Empty>{failed ? 'Weather is unavailable. Retrying soon.' : 'Loading weather'}</Empty>;
  const [text, I] = describe(data.code, data.isDay);
  return (
    <div className="flex h-full flex-col justify-center gap-2.5 px-4 py-3">
      <div className="flex items-center gap-3.5">
        <I size={54} weight="duotone" className="flex-none text-accent" />
        <div className="min-w-0">
          <div className="num text-[1.75rem] leading-none font-[300]">{Math.round(data.temp)}°</div>
          <div className="mt-1 truncate">{text}</div>
        </div>
        <div className="ml-auto flex flex-col gap-0.5 text-right text-[0.75rem] text-dim">
          <span>Feels {Math.round(data.feels)}°</span>
          <span className="flex items-center justify-end gap-1">
            <Wind /> {Math.round(data.wind)} {w.fahrenheit ? 'mph' : 'km/h'}
          </span>
        </div>
      </div>
      {h >= 138 && (
        <div className="flex justify-between border-t border-line pt-2 text-[0.72rem]">
          {data.days.slice(1, 5).map((d) => {
            const [label, D] = describe(d.code);
            return (
              <div key={d.date} className="num flex items-center gap-1" title={label}>
                <span className="text-dim">{new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(new Date(d.date + 'T12:00'))}</span>
                <D size={15} weight="duotone" /> {Math.round(d.hi)}°
              </div>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-1 text-[0.75rem] text-dim">
        <MapPin size={13} /> <span className="truncate">{w.place}</span>
      </div>
    </div>
  );
}
