const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text made safe for an element's content and for a double-quoted attribute. */
export function escapeHtml(text: string): string {
  let out = '';
  for (const ch of text) out += ENTITIES[ch] ?? ch;
  return out;
}
