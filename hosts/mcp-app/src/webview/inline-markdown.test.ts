// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { appendInlineMarkdown } from './inline-markdown.ts';

function render(text: string): HTMLElement {
  const host = document.createElement('div');
  appendInlineMarkdown(document, host, text);
  return host;
}

describe('appendInlineMarkdown', () => {
  it('draws bold, emphasis and code as elements, the rest as text', () => {
    const host = render('**Android, Chrome:** open `https://x.example` with *Wi-Fi* off.');
    expect(host.innerHTML).toBe('<strong>Android, Chrome:</strong> open <code>https://x.example</code> with <em>Wi-Fi</em> off.');
  });

  it('keeps markup inside code as text, and HTML in the source as text', () => {
    const host = render('run `a **b** c` and <script>alert(1)</script>');
    expect(host.querySelector('code')!.textContent).toBe('a **b** c');
    expect(host.querySelector('script')).toBeNull();
    expect(host.textContent).toBe('run a **b** c and <script>alert(1)</script>');
  });

  it('draws an http link as a link and any other target as its label', () => {
    const host = render('see [the guide](https://example.com/guide) or [this](javascript:alert(1))');
    const links = host.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe('https://example.com/guide');
    expect(links[0]!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(host.textContent).toBe('see the guide or this');
  });

  it('leaves an unclosed mark as it was typed', () => {
    expect(render('2 * 3 and a ` alone and **open').textContent).toBe('2 * 3 and a ` alone and **open');
    expect(render('snake_case_name').innerHTML).toBe('snake_case_name');
  });
});
