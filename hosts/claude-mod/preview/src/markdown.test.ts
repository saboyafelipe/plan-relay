import { escapeHtml } from './escape';
import { markdownHtml } from './markdown';

describe('markdownHtml', () => {
  it('draws the formatting: bold, code, a numbered list and a table', () => {
    const html = markdownHtml('**a** `b`\n\n1. one\n2. two\n\n| x | y |\n|---|---|\n| 1 | 2 |\n');
    expect(html).toContain('<strong>a</strong> <code>b</code>');
    expect(html).toContain('<ol>\n<li>one</li>\n<li>two</li>\n</ol>');
    expect(html).toContain('<table>');
  });

  it('a block of HTML comes out as text', () => {
    expect(markdownHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('a link to https, http or file is an anchor with its target; any other is its text', () => {
    expect(markdownHtml('[docs](https://example.com/a?b="c")')).toBe(
      '<p><a href="https://example.com/a?b=&quot;c&quot;" data-href="https://example.com/a?b=&quot;c&quot;">docs</a></p>\n',
    );
    expect(markdownHtml('[run](javascript:alert(1))')).toBe('<p>run</p>\n');
    expect(markdownHtml('[rel](notes.md)')).toBe('<p>rel</p>\n');
  });

  it('an image is its alt text: the preview loads nothing', () => {
    expect(markdownHtml('![a <b>](https://example.com/x.png)')).toBe('<p>a &lt;b&gt;</p>\n');
  });
});

describe('escapeHtml', () => {
  it('the five characters of markup and attributes', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});
