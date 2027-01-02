import { useCallback, useEffect, useRef, useState } from 'react';
import { editing, moduleFor, shell, useEvent, useMonitor, useSettings } from '../lib/store';
import { effectOf, type Effect } from '../theme/theme';
import { useLook } from '../theme/useLook';

interface P {
  x: number;
  y: number;
  /** Depth 0.3 to 1: nearer particles are larger and faster. */
  z: number;
  a: number;
  s: number;
}
const COUNT: Record<Effect, number> = { none: 0, petals: 46, leaves: 30, rain: 190, snow: 150, stars: 70, fog: 5, dust: 60, fireflies: 34 };

/** A shape drawn once, with a radius of 16 pixels, and stamped for every particle: far cheaper than filling a path each time. */
function sprite(color: string, petal = false) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const c = cv.getContext('2d')!;
  c.translate(16, 16);
  c.fillStyle = color;
  c.beginPath();
  if (petal) {
    c.moveTo(0, -16);
    c.quadraticCurveTo(16, -4.8, 0, 16);
    c.quadraticCurveTo(-16, -4.8, 0, -16);
  } else c.arc(0, 0, 16, 0, 7);
  c.fill();
  return cv;
}

/** Ambient particles behind everything. Click-through, and stopped whenever the desktop cannot be seen. */
export default function Fx() {
  const look = useLook();
  const s = useSettings();
  const m = useMonitor();
  const cfg = moduleFor(s, 'desktop', m.key);
  const sh = shell.use();
  const edit = editing.use();
  const ref = useRef<HTMLCanvasElement>(null);
  const kind: Effect = effectOf(cfg.effect, s.wallpaper.engine, look);
  // The speed check asks for stillness for a few seconds, to see what the movement costs.
  const [quiet, setQuiet] = useState(0);
  useEvent<number>('speed:quiet', useCallback((ms) => setQuiet(Date.now() + Math.min(ms, 30_000)), []));
  useEffect(() => {
    if (!quiet) return;
    const t = setTimeout(() => setQuiet(0), quiet - Date.now());
    return () => clearTimeout(t);
  }, [quiet]);
  const paused = !!quiet || edit || (s.performance.pauseWhenCovered && sh.covered.includes(m.id));
  const fps = s.performance.effectsFps;

  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext('2d')!;
    const [W, H] = [innerWidth, innerHeight];
    const k = Math.min(devicePixelRatio, 1.5);
    cv.width = W * k;
    cv.height = H * k;
    g.scale(k, k);
    if (paused || kind === 'none') return;
    const tone = { petals: ['#ffb3d1', '#ffd6e6', '#f58fb8'], leaves: ['#ff9b3d', '#e5602b', '#d9383f'] } as Record<string, string[]>;
    const colors = look.theme.id === 'crimson-forest' ? ['#e0304a', '#ff6a6a', '#a81c36'] : (tone[kind] ?? [look.accent]);
    const n = Math.round(COUNT[kind] * (cfg.effectsDensity * 2) * ((W * H) / (1920 * 1080)) ** 0.5);
    const list: P[] = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, z: 0.3 + Math.random() * 0.7, a: Math.random() * 6.28, s: Math.random() }));
    const petals = colors.map((c) => sprite(c, true));
    const dot = sprite({ snow: '#ffffff', stars: '#e1ecff' }[kind as string] ?? '#fff0be');
    const glow = sprite('#ffde8c');
    const stamp = (img: HTMLCanvasElement, x: number, y: number, r: number, a: number) => {
      if (a < 0.004) return;
      g.globalAlpha = a;
      g.drawImage(img, x - r, y - r, r * 2, r * 2);
    };
    const fog = kind === 'fog' && document.createElement('canvas');
    if (fog) {
      fog.width = fog.height = 256;
      const c = fog.getContext('2d')!;
      const r = c.createRadialGradient(128, 128, 0, 128, 128, 128);
      r.addColorStop(0, 'rgb(225 238 234 / .34)');
      r.addColorStop(1, 'rgb(225 238 234 / 0)');
      c.fillStyle = r;
      c.fillRect(0, 0, 256, 256);
    }
    const draw = (t: number, dt: number) => {
      g.clearRect(0, 0, W, H);
      const wind = Math.sin(t / 5300) * 0.5 + Math.sin(t / 2100) * 0.2;
      for (const p of list) {
        switch (kind) {
          case 'petals':
          case 'leaves': {
            p.y += (16 + 26 * p.z) * dt;
            p.x += (18 + wind * 34 + Math.sin(t / 900 + p.a) * 14) * p.z * dt;
            p.a += dt * (0.6 + p.s);
            const r = (kind === 'petals' ? 5.5 : 7.5) * p.z;
            g.save();
            g.translate(p.x, p.y);
            g.rotate(p.a);
            g.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(p.a * 1.7)));
            stamp(petals[Math.floor(p.s * petals.length)], 0, 0, r, 0.35 + p.z * 0.5);
            g.restore();
            break;
          }
          case 'rain':
            p.y += (620 + 520 * p.z) * dt;
            p.x -= 60 * p.z * dt;
            g.strokeStyle = `rgb(205 222 255 / ${0.07 + p.z * 0.17})`;
            g.lineWidth = p.z * 1.2;
            g.beginPath();
            g.moveTo(p.x, p.y);
            g.lineTo(p.x + 1.8 * p.z, p.y - 20 * p.z);
            g.stroke();
            break;
          case 'snow':
            p.y += (18 + 38 * p.z) * dt;
            p.x += (wind * 24 + Math.sin(t / 1400 + p.a) * 12) * p.z * dt;
            stamp(dot, p.x, p.y, p.z * 2.1, 0.35 + p.z * 0.55);
            break;
          case 'stars':
            stamp(dot, p.x, p.y * 0.7, p.z * 1.3, 0.75 * Math.max(0, Math.sin(t / (900 + p.s * 2400) + p.a)) ** 3);
            break;
          case 'dust':
          case 'fireflies': {
            const fly = kind === 'fireflies';
            p.x += Math.sin(t / 2600 + p.a * 3) * 11 * dt + (fly ? 0 : 5 * p.z * dt);
            p.y += Math.cos(t / 3100 + p.a * 5) * 9 * dt - (fly ? 0 : 3 * dt);
            const on = Math.max(0, Math.sin(t / (1100 + p.s * 1900) + p.a)) ** 2;
            const y = fly ? H * 0.45 + (p.y * 0.5) : p.y;
            stamp(glow, p.x, y, p.z * (fly ? 8 : 5), on * (fly ? 0.16 : 0.1));
            stamp(dot, p.x, y, p.z * 1.6, on * 0.9);
            break;
          }
          case 'fog':
            p.x += 9 * p.z * dt;
            if (p.x > W + 900) p.x = -900;
            if (fog) g.drawImage(fog, p.x - 900, H * (0.4 + p.s * 0.3), 1800, 380);
            continue;
        }
        if (p.y > H + 24) {
          p.y = -24;
          p.x = Math.random() * W;
        }
        if (p.y < -30) p.y = H;
        if (p.x > W + 24) p.x = -20;
        if (p.x < -24) p.x = W + 20;
      }
    };
    // Timer first, then one animation frame: sleeping between frames costs far less than skipping them.
    let timer = 0;
    let frame = 0;
    let last = performance.now();
    const loop = () => {
      timer = window.setTimeout(() => {
        frame = requestAnimationFrame((t) => {
          draw(t, Math.min(0.1, (t - last) / 1000));
          last = t;
          loop();
        });
      }, 1000 / fps - 3);
    };
    loop();
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      g.clearRect(0, 0, W, H);
    };
  }, [kind, paused, fps, cfg.effectsDensity, look.theme.id, m]);
  return <canvas ref={ref} className="size-full" />;
}
