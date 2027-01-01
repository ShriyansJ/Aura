import { invoke } from '@tauri-apps/api/core';
import { call, report } from './bridge';

/** A picture AURA keeps its own copy of. */
export interface Pic {
  file: string;
  thumb: string;
  w: number;
  h: number;
}
export type Found = { kind: 'picture'; pic: Pic } | { kind: 'page'; title: string; links: string[] };
export interface Gathered {
  pics: (Pic & { source?: string })[];
  /** An address that turned out to be a page, for the caller to offer its pictures. */
  page?: { url: string; title: string; links: string[] };
}

export const IMAGE_TYPES = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp'];
export const addBlob = async (b: Blob) => invoke<Pic>('picture_add', new Uint8Array(await b.arrayBuffer()));
export const isLink = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

export async function importPaths(paths: string[]): Promise<Pic[]> {
  const r = await call<{ pics: Pic[]; failed: string[] }>('picture_import', { paths });
  if (r.failed.length) report(`Could not read ${r.failed.slice(0, 3).join(', ')}${r.failed.length > 3 ? ` and ${r.failed.length - 3} more` : ''}.`);
  return r.pics;
}

/** The address of the picture inside dragged or copied page content. */
export function imageIn(html: string): string | null {
  const src = new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src') ?? '';
  return isLink(src) ? src : null;
}

export async function fromLink(url: string): Promise<Gathered> {
  const f = await call<Found>('picture_find', { url });
  return f.kind === 'picture' ? { pics: [{ ...f.pic, source: url }] } : { pics: [], page: { url, title: f.title, links: f.links } };
}

/** Everything usable in a drop or paste: files, a picture dragged out of a browser, or a link. */
export async function gather(d: DataTransfer): Promise<Gathered> {
  // Read at once: the browser empties the transfer as soon as the event ends.
  const files = [...d.files].filter((f) => f.type.startsWith('image/'));
  const other = d.files.length - files.length;
  const html = d.getData('text/html');
  const link = (d.getData('text/uri-list') || d.getData('text/plain')).split('\n').find((l) => isLink(l))?.trim();
  const picture = html ? imageIn(html) : null;
  if (picture) {
    // The address gives the original; what a browser hands over as a file can be a smaller copy.
    try {
      return { pics: [{ ...(await call<Pic>('picture_fetch', { url: picture })), source: link ?? picture }] };
    } catch (e) {
      if (!files.length) throw e;
    }
  }
  if (files.length) {
    const pics: Pic[] = [];
    for (const f of files) await addBlob(f).then((p) => pics.push(p), report);
    return { pics };
  }
  if (link) return fromLink(link);
  if (other) throw 'Only pictures can be added here: JPEG, PNG, WebP, GIF and BMP.';
  return { pics: [] };
}
