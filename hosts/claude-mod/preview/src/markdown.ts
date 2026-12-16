// The Markdown element's text as HTML, the way a surface draws an answer's text: formatting yes, the page's markup no.
// Any HTML written in the text comes out as text, an image as its alt text, and a link whose target is not `https:`,
// `http:` or `file:` as its text, as the engine does.
import { Marked, type Tokens } from 'marked';
import { escapeHtml } from './escape';

const LINKABLE = ['https:', 'http:', 'file:'];

function linkable(href: string): boolean {
  const colon = href.indexOf(':');
  return colon > 0 && LINKABLE.includes(href.slice(0, colon + 1).toLowerCase());
}

const marked = new Marked({
  async: false,
  gfm: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag): string {
      return escapeHtml(text);
    },
    link({ href, tokens }: Tokens.Link): string {
      const text = this.parser.parseInline(tokens);
      if (!linkable(href)) return text;
      return `<a href="${escapeHtml(href)}" data-href="${escapeHtml(href)}">${text}</a>`;
    },
    image({ text }: Tokens.Image): string {
      return escapeHtml(text);
    },
  },
});

export function markdownHtml(text: string): string {
  return marked.parse(text, { async: false });
}
