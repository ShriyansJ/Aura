import { useEffect, useRef, useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import { CheckCircle } from '@phosphor-icons/react';
import { call, report } from '../lib/bridge';
import { advise, round, undoOf, type Advice, type Cost, type Machine } from '../lib/speed';
import { patch, settings, useSettings } from '../lib/store';
import { bytes } from '../lib/time';
import { effectOf, resolve } from '../theme/theme';
import { Group, Line } from './parts';

const SECONDS = 6;
interface Result {
  now: Cost;
  still: Cost | null;
  pc: Machine;
  tips: Advice[];
}

/** Measures what AURA costs on this PC, and offers the settings that would suit it better. */
export function SpeedCheck() {
  const s = useSettings();
  const [step, setStep] = useState<string | null>(null);
  const [got, setGot] = useState<Result | null>(null);
  const [undo, setUndo] = useState<Record<string, any>>({});
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const moving = s.desktop.effects && !s.general.reducedMotion && effectOf(s.desktop.effect, s.wallpaper.engine, resolve(s)) !== 'none';
  const check = async () => {
    setGot(null);
    setUndo({});
    setStep(moving ? 'Measuring, 1 of 2' : 'Measuring');
    try {
      const pc = await call<Machine>('speed_machine');
      // Lets what the click itself set off die down first.
      await new Promise((r) => setTimeout(r, 900));
      const now = await call<Cost>('speed_measure', { seconds: SECONDS });
      let still: Cost | null = null;
      if (moving && live.current) {
        setStep('Measuring without effects, 2 of 2');
        // Ends by itself, so closing this window halfway leaves nothing switched off.
        await emit('speed:quiet', (SECONDS + 1.5) * 1000);
        await new Promise((r) => setTimeout(r, 700));
        still = await call<Cost>('speed_measure', { seconds: SECONDS });
      }
      if (live.current) setGot({ now, still, pc, tips: advise(settings.get(), now, still, pc) });
    } catch (e) {
      report(e);
    }
    if (live.current) setStep(null);
  };
  const apply = (t: Advice) => {
    setUndo({ ...undo, [t.id]: undoOf(settings.get(), t.patch) });
    patch(t.patch);
  };
  const back = (t: Advice) => {
    patch(undo[t.id]);
    setUndo(Object.fromEntries(Object.entries(undo).filter(([k]) => k !== t.id)));
  };
  return (
    <Group title="Speed check" note="Measures what AURA itself uses on this PC, then suggests what would suit it better. Nothing changes until you choose it.">
      <Line name={got ? got.pc.processor || 'This PC' : 'See what AURA uses'} about={<span role="status">{step ?? (got ? `${got.pc.cores} threads, ${Math.round(got.pc.memory / 2 ** 30)} GB of memory, ${got.pc.hz} Hz` : `Takes about ${moving ? 15 : 8} seconds. Leave the PC alone meanwhile for a fair result.`)}</span>}>
        <button className={`btn ${got ? '' : 'primary'}`} disabled={!!step} onClick={() => void check()}>{step ? 'Checking' : got ? 'Check again' : 'Check now'}</button>
      </Line>
      {got && (
        <div className="grid grid-cols-3 gap-6 py-4">
          <Figure name="Processor" value={`${round(got.now.pc)}%`} about={`${round(got.now.core)}% of one thread${got.still ? `, ${round(got.still.core)}% without effects` : ''}`} />
          <Figure name="Graphics card" value={got.now.graphics === null ? 'Not known' : `${round(got.now.graphics)}%`} about={got.still && got.still.graphics !== null ? `${round(got.still.graphics)}% without effects` : undefined} />
          <Figure name="Memory" value={bytes(got.now.memory)} about={`${round((got.now.memory / got.pc.memory) * 100)}% of what this PC has`} />
        </div>
      )}
      {got && <p className="py-2.5 text-[0.76rem] text-dim">This window is counted too, so AURA uses a little less once it is closed.</p>}
      {got?.tips.map((t) => (
        <Line key={t.id} name={t.text} about={t.why}>
          {undo[t.id] ? <button className="btn" onClick={() => back(t)}><CheckCircle size={15} weight="fill" /> Done. Undo</button> : <button className="btn primary" onClick={() => apply(t)}>Use this</button>}
        </Line>
      ))}
      {got && !got.tips.length && <Line name="Nothing to change" about="AURA is already set up well for this PC." />}
    </Group>
  );
}

function Figure({ name, value, about }: { name: string; value: string; about?: string }) {
  return (
    <div>
      <div className="text-dim">{name}</div>
      <div className="num text-[1.5rem] font-[420]">{value}</div>
      {about && <div className="num text-[0.76rem] text-dim">{about}</div>}
    </div>
  );
}
