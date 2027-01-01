import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Slider({ value, min, max, step = 1, onChange, onDone, label }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; onDone?: (v: number) => void; label: string }) {
  return (
    <input
      type="range"
      aria-label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as any}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={(e) => onDone?.(Number(e.currentTarget.value))}
      onKeyUp={(e) => onDone?.(Number(e.currentTarget.value))}
    />
  );
}

/** A fat slider with its name inside. The name turns dark where the white passes over it. */
export function Pill({ value, icon, label, name, onChange, dim }: { value: number; icon: ReactNode; label: string; name: string; onChange: (v: number) => void; dim?: boolean }) {
  const inside = <span className="flex h-full items-center gap-2.5 pr-4 pl-3"><span className="grid w-4.5 flex-none place-items-center">{icon}</span><span className="truncate">{name}</span></span>;
  return (
    <div className={`relative h-9 min-w-0 flex-1 overflow-hidden rounded-full bg-fill transition-opacity has-focus-visible:outline-2 has-focus-visible:outline-accent ${dim ? 'opacity-50' : ''}`}>
      <div className="absolute inset-0">{inside}</div>
      <div className="absolute inset-0 rounded-full bg-ink font-[420] text-tint" style={{ clipPath: `inset(0 calc(${1 - value / 100} * (100% - 2.25rem)) 0 0 round 999px)` }} aria-hidden>{inside}</div>
      <input type="range" aria-label={label} min={0} max={100} value={value} onChange={(e) => onChange(Number(e.target.value))} className="absolute inset-0 !h-full opacity-0" />
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-5.5 w-10 flex-none rounded-full transition-colors duration-200 ${on ? 'bg-ink' : 'bg-fill2'}`}
    >
      <span
        className="absolute top-0.75 left-0.75 size-4 rounded-full transition-transform duration-300 ease-spring"
        style={{ background: on ? 'rgb(var(--tint))' : 'rgb(var(--text))', transform: on ? 'translateX(18px)' : undefined }}
      />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; name: ReactNode; hint?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-fit flex-wrap gap-0.5 rounded-xl bg-fill p-0.75">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          title={o.hint}
          onClick={() => onChange(o.id)}
          className={`rounded-[0.6rem] px-3 py-1 transition-colors ${value === o.id ? 'bg-ink text-tint' : 'text-dim hover:text-ink'}`}
        >
          {o.name}
        </button>
      ))}
    </div>
  );
}

/** Text that commits on Enter or blur and reverts on Escape. */
export function Editable({ value, onCommit, placeholder, className = '', area, label }: { value: string; onCommit: (v: string) => void; placeholder?: string; className?: string; area?: boolean; label: string }) {
  const [draft, set] = useState(value);
  const cancelled = useRef(false);
  useEffect(() => set(value), [value]);
  const Tag = area ? 'textarea' : 'input';
  return (
    <Tag
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e: any) => set(e.target.value)}
      onBlur={() => {
        if (!cancelled.current && draft !== value) onCommit(draft);
        cancelled.current = false;
      }}
      onKeyDown={(e: any) => {
        if (e.key === 'Enter' && !area) e.currentTarget.blur();
        if (e.key === 'Escape') {
          cancelled.current = true;
          set(value);
          e.currentTarget.blur();
        }
      }}
      className={`min-w-0 resize-none bg-transparent outline-none ${className}`}
    />
  );
}

/** An input that hands over its text on Enter and clears itself. */
export function Adder({ placeholder, onAdd, autoFocus }: { placeholder: string; onAdd: (text: string) => void; autoFocus?: boolean }) {
  const [v, set] = useState('');
  return (
    <form
      className="w-full"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim()) onAdd(v.trim());
        set('');
      }}
    >
      <input className="field" autoFocus={autoFocus} aria-label={placeholder} placeholder={placeholder} value={v} onChange={(e) => set(e.target.value)} />
    </form>
  );
}

export function Ring({ value, size, stroke = 6, children }: { value: number; size: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid flex-none place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-fill2" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" className="stroke-accent transition-[stroke-dashoffset] duration-500" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))} opacity={value > 0.002 ? 1 : 0} />
      </svg>
      {children}
    </div>
  );
}

/** Steps through `n` frames. A CSS loop would redraw at the display's full rate for art that changes a few
 *  times a second, which on a 240 Hz screen cost a third of a processor core. */
export function useSteps(n: number, fps: number) {
  const [i, set] = useState(0);
  useEffect(() => {
    set(0);
    const still = document.documentElement.dataset.still === 'true';
    const t = setInterval(() => set((k) => (k + 1) % n), still ? 1000 : 1000 / fps);
    return () => clearInterval(t);
  }, [n, fps]);
  return i % n;
}

const BARS = [[4, 9, 12, 7, 5, 10], [10, 6, 4, 8, 12, 7], [6, 11, 8, 12, 5, 4]];
export function Equalizer() {
  const i = useSteps(6, 5);
  return (
    // On a layer of its own: repainting the panel behind it five times a second is what costs.
    <span className="flex h-3 w-3.25 flex-none items-end gap-0.5 contain-strict will-change-transform" aria-hidden>
      {BARS.map((b, k) => <i key={k} className="block h-3 w-0.75 origin-bottom rounded-full bg-ink" style={{ transform: `scaleY(${b[i] / 12})` }} />)}
    </span>
  );
}
