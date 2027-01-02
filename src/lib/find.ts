/** Small helpers behind the search box in settings. All pure, so they can be tested without a window. */

/** Letters and digits only, without accents, so "cafe" finds "Café" and "wifi" finds "Wi-Fi". */
export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f'’-]/g, '').toLowerCase().replace(/[^\p{L}\p{N}+%.]+/gu, ' ').trim();

/** Whether two words differ by one slip: a letter wrong, missing, extra or swapped with its neighbour. */
export function slip(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [x, y] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  return x.length + y.length <= 2 || (x.length === 2 && x === [...y].reverse().join(''));
}

/** How well a name fits what was typed; 0 is not at all. Every word must be found, in the name or among `words`. */
export function fits(query: string, name: string, words = '') {
  const q = plain(query);
  const n = plain(name);
  if (!q) return 0;
  if (n === q) return 100;
  const [inName, also] = [n.split(' '), plain(words).split(' ')];
  let sum = 0;
  for (const w of q.split(' ')) {
    // A slip only counts in words long enough to be sure of.
    const s = inName.includes(w) ? 10 : inName.some((x) => x.startsWith(w)) ? 8 : also.includes(w) ? 6 : also.some((x) => x.startsWith(w)) ? 5 : w.length > 2 && n.replaceAll(' ', '').includes(w) ? 4 : w.length > 3 && inName.some((x) => slip(w, x) || slip(w, x.slice(0, w.length))) ? 3 : w.length > 3 && also.some((x) => slip(w, x)) ? 2 : 0;
    if (!s) return 0;
    sum += s;
  }
  return sum / q.split(' ').length + (n.startsWith(q) ? 8 : 0) + Math.max(0, 2 - n.length / 20);
}

/** Works out a sum: + - * / ^ and brackets, "18% of 240", "200 + 10%". Null when it is not one. */
export function sum(line: string): number | null {
  const s = line.toLowerCase().replace(/[×x](?=\s*[\d(.-])/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/=\s*$/, '').replace(/%\s*of\b/g, '/100*').replace(/\s+/g, '');
  if (!/^[\d.()+\-*/^%]+$/.test(s) || !/\d[)%]*[+\-*/^%]/.test(s)) return null;
  let i = 0;
  const atom = (): number => {
    if (s[i] === '-') return i++, -power();
    if (s[i] === '+') return i++, power();
    if (s[i] === '(') {
      i++;
      const v = add();
      if (s[i++] !== ')') throw 0;
      return v;
    }
    const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return Number(m[0]);
  };
  const power = (): number => {
    const v = atom();
    return s[i] === '^' ? (i++, v ** power()) : v;
  };
  /** A number followed by %, unless the sign goes on to mean a remainder, which nobody types here. */
  const part = () => {
    const v = power();
    if (s[i] !== '%') return { v, pct: false };
    i++;
    return { v: v / 100, pct: true };
  };
  const times = () => {
    let { v, pct } = part();
    while (s[i] === '*' || s[i] === '/') {
      const by = s[i++] === '*';
      const n = part().v;
      v = by ? v * n : v / n;
      pct = false;
    }
    return { v, pct };
  };
  function add(): number {
    let v = times().v;
    while (s[i] === '+' || s[i] === '-') {
      const sign = s[i++] === '+' ? 1 : -1;
      const n = times();
      v += sign * (n.pct ? v * n.v : n.v);
    }
    return v;
  }
  try {
    const v = add();
    return i === s.length && Number.isFinite(v) ? Number(v.toPrecision(12)) : null;
  } catch {
    return null;
  }
}

/** Minutes, from "timer 10", "focus 25 min", "10 minute timer" or "timer 1h". */
export function timer(line: string): number | null {
  const m = /^(?:set (?:a )?)?(?:timer|focus|countdown)(?: for)? (\d{1,3}) ?(h|hours?|m|mins?|minutes?)?$/i.exec(line.trim()) ?? /^(\d{1,3}) ?(h|hours?|m|mins?|minutes?) (?:timer|focus)$/i.exec(line.trim());
  const n = m && Number(m[1]) * (/^h/i.test(m[2] ?? '') ? 60 : 1);
  return n && n <= 600 ? n : null;
}
