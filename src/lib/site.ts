/** "https://www.YouTube.com/watch" to "youtube.com". */
export function site(text: string): string | null {
  try {
    const h = new URL(/^[a-z]+:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`).hostname.replace(/^www\./, '').replace(/\.$/, '');
    return h.includes('.') && !/^[\d.]+$/.test(h) ? h : null;
  } catch {
    return null;
  }
}
