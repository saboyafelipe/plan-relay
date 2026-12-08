// Inline Markdown of a task's line (a step, a checklist item, a goal) drawn as DOM nodes: `code`, **strong**, *emphasis*
// or _emphasis_, and [links](https://…). Everything else, HTML included, stays text: the screen never sets innerHTML
// from a plan file. A scanner, not a regular expression, so a long line costs one pass.

function isWordChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code > 127;
}

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || ch === ' ' || ch === '\t' || ch === '\n';
}

/** The index of the closing single `mark` of an emphasis that opens at `start`, or -1. */
function emphasisEnd(text: string, start: number, mark: string): number {
  if (isSpace(text[start + 1])) return -1;
  if (mark === '_' && isWordChar(text[start - 1])) return -1;
  for (let i = start + 2; i < text.length; i++) {
    if (text[i] !== mark || text[i + 1] === mark) continue;
    if (isSpace(text[i - 1])) continue;
    if (mark === '_' && isWordChar(text[i + 1])) continue;
    return i;
  }
  return -1;
}

/** The index of the `)` that closes a link target opening at `start`, counting the parentheses inside it, or -1. */
function linkEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** Appends the nodes of `text` to `parent`. */
export function appendInlineMarkdown(doc: Document, parent: Node, text: string): void {
  let plain = '';
  const flush = () => {
    if (plain) parent.appendChild(doc.createTextNode(plain));
    plain = '';
  };
  const wrap = (tag: string, inner: string) => {
    flush();
    const el = doc.createElement(tag);
    appendInlineMarkdown(doc, el, inner);
    parent.appendChild(el);
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        const code = doc.createElement('code');
        code.textContent = text.slice(i + 1, end);
        parent.appendChild(code);
        i = end + 1;
        continue;
      }
    } else if (ch === '*' && text[i + 1] === '*') {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        wrap('strong', text.slice(i + 2, end));
        i = end + 2;
        continue;
      }
    } else if (ch === '*' || ch === '_') {
      const end = emphasisEnd(text, i, ch);
      if (end > 0) {
        wrap('em', text.slice(i + 1, end));
        i = end + 1;
        continue;
      }
    } else if (ch === '[') {
      const close = text.indexOf('](', i + 1);
      const end = close < 0 ? -1 : linkEnd(text, close + 2);
      if (close > i + 1 && end > close + 2) {
        const label = text.slice(i + 1, close);
        const href = text.slice(close + 2, end).trim();
        if (href.startsWith('https://') || href.startsWith('http://')) {
          flush();
          const a = doc.createElement('a');
          a.setAttribute('href', href);
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
          appendInlineMarkdown(doc, a, label);
          parent.appendChild(a);
        } else {
          flush();
          appendInlineMarkdown(doc, parent, label);
        }
        i = end + 1;
        continue;
      }
    }
    plain += ch;
    i++;
  }
  flush();
}
