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
/** A time drawn as a dot matrix, with the unlit dots faintly there. */
export function Dots({ text, height }: { text: string; height: number }) {
  let x = 0;
  const cells: React.ReactNode[] = [];
  [...text].forEach((ch, i) => {
    const g = DOTS[ch] ?? DOTS[':'];
    g.forEach((row, y) => [...row].forEach((c, k) => cells.push(<circle key={`${i}-${y}-${k}`} cx={x + k + 0.5} cy={y + 0.5} r={0.43} className={c === '1' ? 'fill-ink' : 'fill-ink/6'} />)));
    x += g[0].length + 1;
  });
  return (
    <svg viewBox={`0 0 ${x - 1} 7`} style={{ height }} className="w-auto flex-none self-start" role="img" aria-label={text}>
      {cells}
    </svg>
  );
}
