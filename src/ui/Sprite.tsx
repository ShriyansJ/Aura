import sheet from '../../shared/companions.json';
import { slotOf, type Anim, type Thing, type Wear } from '../lib/cat';
import { useSteps } from './controls';

const [CW, CH] = sheet.cell;
/** Room above the cat for hats. They may stick out of the box, which is as tall as the cat. */
const ABOVE = sheet.floor - sheet.tall;
export const BOX = [CW, CH - ABOVE] as const;
/** How far a bed lifts whoever is on it. */
const RAISED = 3;

const layer = (file: string, row: number, i: number, scale: number) => ({ image: `url(/companions/${file}.png)`, at: `${-i * CW * scale}px ${-row * CH * scale}px` });

interface Props {
  id: string;
  anim: Anim;
  scale: number;
  flip?: boolean;
  /** How much faster than usual it moves. */
  rate?: number;
  wear?: Wear[];
  /** A bowl, toy or bed in front of it. Bowls are shown at `level`, from full at 0 to empty at 4. */
  thing?: Thing | null | false;
  level?: number;
}
/** One looping animation from a character's sheet, with what it wears and uses. */
export function Sprite({ id, anim, scale, flip, rate = 1, wear = [], thing, level = 0 }: Props) {
  const a = sheet.animations[anim];
  const i = useSteps(a.frames, a.fps * rate);
  const t = thing && sheet.things[thing];
  const cat = [...wear.toReversed().map((w) => layer(`wear/${w}`, a.row, i, scale)), layer(id, a.row, i, scale)];
  const size = { position: 'absolute', left: 0, bottom: 0, width: CW * scale, height: CH * scale, backgroundSize: `${CW * sheet.columns * scale}px auto`, imageRendering: 'pixelated' } as const;
  return (
    <div className="relative" style={{ width: BOX[0] * scale, height: BOX[1] * scale, transform: flip ? 'scaleX(-1)' : undefined }}>
      <div data-cat={anim} style={{ ...size, bottom: thing && slotOf(thing) === 'bed' ? RAISED * scale : 0, backgroundImage: cat.map((c) => c.image).join(), backgroundPosition: cat.map((c) => c.at).join() }} />
      {t && <div data-thing={thing} style={{ ...size, backgroundImage: `url(/companions/things.png)`, backgroundPosition: layer('', t.row, t.kind === 'food' ? level : i % t.frames, scale).at }} />}
    </div>
  );
}

/** One thing by itself, cut to its edges. `shade` shows only its shape. */
export function Item({ id, scale, shade }: { id: string; scale: number; shade?: boolean }) {
  const t = sheet.things[id as Thing];
  const [x, y, w, h] = (t ?? sheet.wear[id as Wear]).box;
  const image = `url(/companions/${t ? 'things' : `wear/${id}`}.png)`;
  const size = `${CW * sheet.columns * scale}px auto`;
  const at = `${-x * scale}px ${-((t?.row ?? sheet.animations.sit.row) * CH + y) * scale}px`;
  return <span aria-hidden className={`block ${shade ? 'bg-ink opacity-25' : ''}`} style={{ width: w * scale, height: h * scale, imageRendering: 'pixelated', ...(shade ? { maskImage: image, maskSize: size, maskPosition: at } : { backgroundImage: image, backgroundSize: size, backgroundPosition: at }) }} />;
}
