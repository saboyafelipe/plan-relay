import { fakeElements } from '../../src/testing/ui';
import { renderPane, type TreeNode } from './render';

const el = fakeElements();
const { Box, Text, Button, Input, Select, Markdown, Progress, Svg } = el;
const noop = () => undefined;

/** The pane's HTML without the root wrapper and the hover rules: what a single element draws as. */
function body(tree: TreeNode | string, surface: 'desktop' | 'terminal' | 'vscode' = 'desktop'): string {
  const html = renderPane(tree, surface);
  const open = html.indexOf('>', html.indexOf('<div class="pr-root')) + 1;
  const content = html.slice(open, html.lastIndexOf('</div>'));
  return content.replace(/^<style>[^<]*<\/style>/, '');
}

function rules(tree: TreeNode, surface: 'desktop' | 'terminal' | 'vscode' = 'desktop'): string {
  const match = /<style>([^<]*)<\/style>/.exec(renderPane(tree, surface));
  return match?.[1] ?? '';
}

describe('renderPane', () => {
  it('wraps the tree in a root named for the surface and the theme', () => {
    expect(renderPane('hi', 'desktop')).toBe('<div class="pr-root pr-desktop pr-dark">hi</div>');
    expect(renderPane('hi', 'terminal', 'light')).toBe('<div class="pr-root pr-terminal pr-light">hi</div>');
  });

  describe('Box', () => {
    it('a flex row by default, as Ink lays a Box out', () => {
      expect(body(Box({}) as TreeNode)).toBe('<div class="pr-box" style="flex-direction:row"></div>');
    });

    it('maps the layout props to flexbox, cells to ch and lines, steps to the surface measure', () => {
      const html = body(
        Box({
          flexDirection: 'column',
          flexWrap: 'wrap',
          flexGrow: 1,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'sm',
          columnGap: 2,
          rowGap: 1,
          width: '100%',
          minWidth: 0,
          height: 1,
          marginTop: 'xs',
          padding: 'md',
          paddingX: 1,
          paddingLeft: 'lg',
        }) as TreeNode,
      );
      expect(html).toBe(
        '<div class="pr-box" style="flex-direction:column;flex-wrap:wrap;flex-grow:1;flex-shrink:0;align-items:center;' +
          'justify-content:space-between;gap:8px;column-gap:2ch;row-gap:1lh;width:100%;min-width:0ch;height:1lh;' +
          'margin-top:4px;padding:12px;padding-left:1ch;padding-right:1ch;padding-left:16px"></div>',
      );
    });

    it('a column that does not set its alignment is marked, so a Button in it keeps the width of its label', () => {
      expect(body(Box({ flexDirection: 'column' }) as TreeNode)).toBe('<div class="pr-box pr-col" style="flex-direction:column"></div>');
      expect(body(Box({ flexDirection: 'column-reverse' }) as TreeNode)).toBe(
        '<div class="pr-box pr-col" style="flex-direction:column-reverse"></div>',
      );
      expect(body(Box({ flexDirection: 'column', alignItems: 'stretch' }) as TreeNode)).toBe(
        '<div class="pr-box" style="flex-direction:column;align-items:stretch"></div>',
      );
    });

    it('the terminal maps the steps to cells', () => {
      expect(body(Box({ gap: 'xs', padding: 'xl' }) as TreeNode, 'terminal')).toBe(
        '<div class="pr-box" style="flex-direction:row;gap:1lh 1ch;padding:4lh 4ch"></div>',
      );
    });

    it('a width that is neither cells nor a percent is dropped', () => {
      expect(body(Box({ width: '10px;color:red' }) as TreeNode)).toBe('<div class="pr-box" style="flex-direction:row"></div>');
    });

    it('border, theme and raw colors; a color that is neither is dropped', () => {
      expect(body(Box({ borderStyle: 'round', borderColor: 'error', backgroundColor: '#8881' }) as TreeNode)).toBe(
        '<div class="pr-box pr-border pr-round" style="flex-direction:row;border-color:var(--pr-c-error);background-color:#8881"></div>',
      );
      expect(body(Box({ borderStyle: 'single', borderDimColor: true, backgroundColor: 'red;x:y' }) as TreeNode)).toBe(
        '<div class="pr-box pr-border pr-border-dim" style="flex-direction:row"></div>',
      );
    });

    it('display none stays in the page, hidden', () => {
      expect(body(Box({ display: 'none' }) as TreeNode)).toBe('<div class="pr-box" style="flex-direction:row;display:none"></div>');
    });

    it('a graphical surface puts xs between the Buttons of a row with no gap; the terminal does not', () => {
      const row = Box({ children: [Button({ key: 'a', label: 'A', onPress: noop }), Button({ key: 'b', label: 'B', onPress: noop })] });
      expect(body(row as TreeNode)).toContain('style="flex-direction:row;column-gap:4px"');
      expect(body(row as TreeNode, 'terminal')).toContain('style="flex-direction:row"');
    });

    it('overflowX scroll scrolls on the Desktop and cuts at the edge on the terminal and VS Code', () => {
      const wide = Box({ overflowX: 'scroll', children: Text({ children: 'row' }) }) as TreeNode;
      expect(body(wide)).toContain('class="pr-box pr-scroll-x"');
      expect(body(wide, 'vscode')).toContain('class="pr-box pr-cut-x"');
      expect(body(wide, 'terminal')).toContain('class="pr-box pr-cut-x"');
    });
  });

  describe('Text', () => {
    it('escapes the text', () => {
      expect(body(Text({ children: '<script>alert("x")</script> & \'y\'' }) as TreeNode)).toBe(
        '<span class="pr-text">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;</span>',
      );
    });

    it('size, weight, mono, tabular and colors', () => {
      expect(
        body(Text({ size: 'heading', weight: 'semibold', mono: true, tabular: true, color: 'success', children: '12' }) as TreeNode),
      ).toBe('<span class="pr-text pr-size-heading pr-weight-semibold pr-mono pr-tabular" style="color:var(--pr-c-success)">12</span>');
      expect(body(Text({ bold: true, dimColor: true, backgroundColor: '#8882', children: 'x' }) as TreeNode)).toBe(
        '<span class="pr-text pr-weight-semibold pr-dim" style="background-color:#8882">x</span>',
      );
    });

    it('the terminal has one size and draws semibold as bold', () => {
      expect(body(Text({ size: 'title', weight: 'semibold', children: 'x' }) as TreeNode, 'terminal')).toBe(
        '<span class="pr-text pr-weight-bold">x</span>',
      );
      expect(body(Text({ weight: 'medium', children: 'x' }) as TreeNode, 'terminal')).toBe('<span class="pr-text">x</span>');
    });

    it('wrap: the Desktop always cuts at the end, the terminal draws an ellipsis even on clip', () => {
      expect(body(Text({ wrap: 'truncate-start', children: 'x' }) as TreeNode)).toBe('<span class="pr-text pr-cut">x</span>');
      expect(body(Text({ wrap: 'clip', children: 'x' }) as TreeNode)).toBe('<span class="pr-text pr-cut pr-clip">x</span>');
      expect(body(Text({ wrap: 'clip', children: 'x' }) as TreeNode, 'terminal')).toBe('<span class="pr-text pr-cut">x</span>');
      expect(body(Text({ wrap: 'truncate-start', children: 'x' }) as TreeNode, 'terminal')).toBe(
        '<span class="pr-text pr-cut pr-cut-start">x</span>',
      );
    });

    it('maxLines clamps a whole number of rows; anything else is dropped', () => {
      expect(body(Text({ maxLines: 2, children: 'x' }) as TreeNode)).toBe(
        '<span class="pr-text pr-clamp" style="-webkit-line-clamp:2">x</span>',
      );
      expect(body(Text({ maxLines: 0.5, children: 'x' }) as TreeNode)).toBe('<span class="pr-text">x</span>');
    });

    it('a Text inside a Text stays inline', () => {
      expect(body(Text({ children: ['a ', Text({ weight: 'bold', children: 'b' })] }) as TreeNode)).toBe(
        '<span class="pr-text">a <span class="pr-text pr-weight-bold">b</span></span>',
      );
    });
  });

  describe('hover', () => {
    it('a keyed Box lights its own hover, and reveals a child drawn display none', () => {
      const tree = Box({
        key: 'row',
        hover: { backgroundColor: '#8883' },
        children: [
          Text({ children: 'F1-01' }),
          Box({ display: 'none', hover: { display: 'flex' }, children: Text({ children: 'Open ›' }) }),
        ],
      }) as TreeNode;
      const html = body(tree);
      expect(html).toContain('<div class="pr-box pr-k0 pr-h0" data-key="row"');
      expect(html).toContain('<div class="pr-box pr-h1" style="flex-direction:row;display:none">');
      expect(rules(tree)).toBe('.pr-k0:hover.pr-h0{background-color:#8883 !important}.pr-k0:hover .pr-h1{display:flex !important}');
    });

    it('a scope lights every element that names it, wherever the pointer is among them', () => {
      const tree = Box({
        children: [
          Box({ hover: { scope: 'line', backgroundColor: 'suggestion' } }),
          Button({
            key: 'open',
            plain: true,
            hover: { scope: 'line', color: 'suggestion', underline: true },
            onPress: noop,
            label: 'Open',
          }),
        ],
      }) as TreeNode;
      expect(body(tree)).toContain('data-scope="s0"');
      expect(rules(tree)).toBe(
        '.pr-root:has([data-scope="s0"]:hover) .pr-h0{background-color:var(--pr-c-suggestion) !important}' +
          '.pr-root:has([data-scope="s0"]:hover) .pr-h1{color:var(--pr-c-suggestion) !important;text-decoration:underline !important}',
      );
    });

    it('a Text hover outside a keyed Box and with no scope is refused, as the engine refuses it', () => {
      const tree = Box({ children: Text({ hover: { bold: true }, children: 'x' }) }) as TreeNode;
      expect(rules(tree)).toBe('');
      expect(body(tree)).toBe('<div class="pr-box" style="flex-direction:row"><span class="pr-text">x</span></div>');
    });

    it('a Text hover dims, bolds and paints its background', () => {
      const tree = Box({ key: 'k', children: Text({ hover: { dimColor: true, bold: true, backgroundColor: 'warning' }, children: 'x' }) });
      expect(rules(tree as TreeNode)).toBe(
        '.pr-k0:hover .pr-h0{background-color:var(--pr-c-warning) !important;color:var(--pr-dim) !important;font-weight:600 !important}',
      );
    });

    it('a Box hover dims its border', () => {
      expect(rules(Box({ key: 'k', borderStyle: 'round', hover: { borderDimColor: true } }) as TreeNode)).toBe(
        '.pr-k0:hover.pr-h0{border-color:var(--pr-dim) !important}',
      );
    });
  });

  describe('Button', () => {
    it('the default pill, with its key, hotkey and accessible name', () => {
      expect(body(Button({ key: 'run', label: 'Run <task>', hotkey: 'r', onPress: noop }) as TreeNode)).toBe(
        '<button type="button" class="pr-button" data-key="run" data-hotkey="r">Run &lt;task&gt;</button>',
      );
    });

    it('primary, plain, dim, autofocus; plain wins over primary', () => {
      expect(body(Button({ key: 'a', label: 'A', variant: 'primary', autoFocus: true, onPress: noop }) as TreeNode)).toBe(
        '<button type="button" class="pr-button pr-primary" data-key="a" autofocus>A</button>',
      );
      expect(body(Button({ key: 'b', label: 'B', variant: 'primary', plain: true, dimColor: true, onPress: noop }) as TreeNode)).toBe(
        '<button type="button" class="pr-button pr-plain pr-dim" data-key="b">B</button>',
      );
    });

    it('children Text when there is no label', () => {
      expect(body(Button({ key: 'c', onPress: noop, children: ['Run ', Text({ dimColor: true, children: 'F1-02' })] }) as TreeNode)).toBe(
        '<button type="button" class="pr-button" data-key="c">Run <span class="pr-text pr-dim">F1-02</span></button>',
      );
    });

    it('the Desktop draws its own close control for a dismiss Button; the terminal ignores the role', () => {
      const close = Button({ key: 'x', role: 'dismiss', label: 'Close', onPress: noop }) as TreeNode;
      expect(body(close)).toBe('<button type="button" class="pr-button pr-dismiss" data-key="x" aria-label="Close">×</button>');
      expect(body(close, 'terminal')).toBe('<button type="button" class="pr-button" data-key="x">[ Close ]</button>');
    });

    it('the terminal draws [ label ], and a plain one as its hotkey and label', () => {
      expect(body(Button({ key: 'a', label: 'Run', onPress: noop }) as TreeNode, 'terminal')).toBe(
        '<button type="button" class="pr-button" data-key="a">[ Run ]</button>',
      );
      expect(body(Button({ key: 'b', label: 'Open', plain: true, hotkey: '1', onPress: noop }) as TreeNode, 'terminal')).toBe(
        '<button type="button" class="pr-button pr-plain" data-key="b" data-hotkey="1">1: Open</button>',
      );
    });
  });

  describe('Input and Select', () => {
    it('Input: a fixed-width field with its key, value, placeholder and name', () => {
      expect(
        body(Input({ key: 'search', label: 'Search', placeholder: 'Find "x"', value: 'a<b', autoFocus: true, onSubmit: noop }) as TreeNode),
      ).toBe(
        '<input type="text" class="pr-input" data-key="search" aria-label="Search" placeholder="Find &quot;x&quot;" value="a&lt;b" autofocus>',
      );
    });

    it('Select: the native control, its options escaped and the value selected', () => {
      expect(
        body(
          Select({
            key: 'state',
            label: 'State',
            value: 'b',
            options: [{ value: 'a', label: 'All <tasks>' }, { value: 'b' }],
            onSelect: noop,
          }) as TreeNode,
        ),
      ).toBe(
        '<select class="pr-select" data-key="state" aria-label="State"><option value="a">All &lt;tasks&gt;</option><option value="b" selected>b</option></select>',
      );
    });
  });

  describe('Markdown', () => {
    it('renders the text and escapes any HTML in it', () => {
      const html = body(Markdown({ key: 'md', text: '**bold** <img src=x onerror=alert(1)>', dimColor: true }) as TreeNode);
      expect(html).toBe(
        '<div class="pr-markdown pr-dim" data-key="md"><p><strong>bold</strong> &lt;img src=x onerror=alert(1)&gt;</p>\n</div>',
      );
    });
  });

  describe('Progress', () => {
    it('a thin bar with no track, the figure as given', () => {
      expect(body(Progress({ label: 'Phase 1', value: 2, max: 5, valueText: '2 of 5', color: 'success' }) as TreeNode)).toBe(
        '<div class="pr-progress" role="progressbar" aria-label="Phase 1" aria-valuenow="2" aria-valuemin="0" aria-valuemax="5">' +
          '<span class="pr-progress-label">Phase 1</span><span class="pr-progress-value">2 of 5</span>' +
          '<span class="pr-progress-bar" style="width:40%;background-color:var(--pr-c-success)"></span></div>',
      );
    });

    it("the surface's own percent when there is no valueText; the value is kept between 0 and max", () => {
      expect(body(Progress({ label: 'L', value: 9 }) as TreeNode)).toContain(
        '<span class="pr-progress-value">100%</span><span class="pr-progress-bar" style="width:100%"></span>',
      );
    });

    it('with no value: «Running…» on the Desktop, a spinner on the terminal', () => {
      expect(body(Progress({ label: 'Queued' }) as TreeNode)).toBe(
        '<div class="pr-progress pr-running" role="progressbar" aria-label="Queued"><span class="pr-progress-label">Queued</span><span class="pr-progress-value">Running…</span></div>',
      );
      expect(body(Progress({ label: 'Queued' }) as TreeNode, 'terminal')).toBe(
        '<div class="pr-progress pr-running" role="progressbar" aria-label="Queued"><span class="pr-spinner">⠋</span><span class="pr-progress-label">Queued</span></div>',
      );
    });
  });

  describe('Svg', () => {
    const source = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="4" height="4"/></svg>';

    it('an isolated image from a data: URL, never markup in the page', () => {
      const html = body(Svg({ source, alt: '50 "percent"', width: 40, height: 4 }) as TreeNode);
      expect(html).toBe(
        `<img class="pr-svg" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}" alt="50 &quot;percent&quot;" width="40" height="4">`,
      );
      expect(html).not.toContain('<svg');
    });

    it('interactive on the Desktop: a sandboxed frame; VS Code always an image', () => {
      const svg = Svg({ source, alt: 'ring', isInteractive: true, width: 14 }) as TreeNode;
      expect(body(svg)).toBe(
        `<iframe class="pr-svg" sandbox="" title="ring" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}" width="14"></iframe>`,
      );
      expect(body(svg, 'vscode')).toMatch(/^<img class="pr-svg" /);
    });

    it('with no width, the image takes the width of its slot', () => {
      expect(body(Svg({ source, alt: 'bar', height: 6 }) as TreeNode)).toMatch(/^<img class="pr-svg pr-svg-fill" .* height="6">$/);
    });

    it('the terminal has no Svg: its alt text', () => {
      expect(body(Svg({ source, alt: '50 <percent>' }) as TreeNode, 'terminal')).toBe('<span class="pr-text">50 &lt;percent&gt;</span>');
    });
  });

  it('an unknown element draws as a fragment of its children', () => {
    const tree: TreeNode = { type: 'Client', props: { key: 'c' }, children: ['a', Text({ children: 'b' }) as TreeNode] };
    expect(body(tree)).toBe('a<span class="pr-text">b</span>');
  });

  it('a Button with children and a label draws the children, and the label names it', () => {
    expect(body(Button({ key: 'm', plain: true, label: 'More actions', onPress: noop, children: '⋯' }) as TreeNode)).toBe(
      '<button type="button" class="pr-button pr-plain" data-key="m" aria-label="More actions">⋯</button>',
    );
    expect(body(Button({ key: 'n', label: 'Run', onPress: noop }) as TreeNode)).toBe(
      '<button type="button" class="pr-button" data-key="n">Run</button>',
    );
  });

  it('a dismiss Button with no label is named by its text', () => {
    expect(body(Button({ key: 'x', role: 'dismiss', onPress: noop, children: ['Close ', Text({ children: 'pane' })] }) as TreeNode)).toBe(
      '<button type="button" class="pr-button pr-dismiss" data-key="x" aria-label="Close pane">×</button>',
    );
  });

  it('a Text or a Box names its hover scope; a hover with nothing to restyle adds no rule', () => {
    const tree = Box({
      key: 'k',
      borderStyle: 'double',
      hover: { scope: 'line' },
      children: [
        Text({ hover: { scope: 'line', color: 'success' }, children: 'x' }),
        Text({ hover: { scope: 'line', color: 'nope' }, children: 'y' }),
      ],
    }) as TreeNode;
    expect(body(tree)).toBe(
      '<div class="pr-box pr-border pr-double pr-k0" data-key="k" style="flex-direction:row">' +
        '<span class="pr-text pr-h0" data-scope="s0">x</span><span class="pr-text">y</span></div>',
    );
    expect(rules(tree)).toBe('.pr-root:has([data-scope="s0"]:hover) .pr-h0{color:var(--pr-c-success) !important}');
  });

  it('malformed props are dropped, never written to the page', () => {
    expect(
      body(
        Box({
          flexDirection: 'diagonal',
          flexGrow: Infinity,
          gap: -1,
          columnGap: 'huge',
          width: '%',
          minWidth: ' 5%',
          height: -2,
          backgroundColor: '#12',
          borderColor: '#zzz',
        }),
      ),
    ).toBe('<div class="pr-box" style="flex-direction:row"></div>');
    expect(body(Select({ key: 's', options: 'none', autoFocus: true, onSelect: noop }))).toBe(
      '<select class="pr-select" data-key="s" autofocus></select>',
    );
    expect(body(Markdown({ text: undefined }))).toBe('<div class="pr-markdown"></div>');
    expect(body(Progress({ label: 'L', value: 1, max: 0 }) as TreeNode)).toContain('pr-running');
    expect(body(Progress({ value: 1, max: Number.NaN }))).toContain('aria-label=""');
    expect(body(Svg({}))).toBe('<img class="pr-svg pr-svg-fill" src="data:image/svg+xml;charset=utf-8," alt="">');
    expect(body(Button({ onPress: noop }) as TreeNode, 'terminal')).toBe('<button type="button" class="pr-button">[  ]</button>');
  });
});
