import { paneCss, previewDocument } from './css';

describe('paneCss', () => {
  it('both themes on every surface, each theme key a variable', () => {
    for (const surface of ['desktop', 'terminal', 'vscode'] as const) {
      const css = paneCss(surface);
      expect(css).toContain('.pr-root.pr-dark{--pr-c-text:');
      expect(css).toContain('.pr-root.pr-light{--pr-c-text:');
      expect(css).toContain('--pr-c-diffRemovedWord:');
    }
  });

  it('the Desktop has sizes and a fixed-width field; the terminal one monospaced size', () => {
    expect(paneCss('desktop')).toContain('.pr-size-caption{font-size:11.5px}');
    expect(paneCss('desktop')).toContain('.pr-input{width:190px;');
    expect(paneCss('terminal')).not.toContain('.pr-size-');
    expect(paneCss('terminal')).toContain('ui-monospace');
  });

  it('a label starts at the left; on a graphical surface a Button in a column keeps the width of its label', () => {
    for (const surface of ['desktop', 'terminal', 'vscode'] as const) expect(paneCss(surface)).toContain('text-align:left');
    for (const surface of ['desktop', 'vscode'] as const)
      expect(paneCss(surface)).toContain('.pr-root>.pr-button,.pr-col>.pr-button{align-self:flex-start}');
    expect(paneCss('terminal')).not.toContain('align-self:flex-start');
  });

  it('on a graphical surface, an Svg with no width fills its slot', () => {
    for (const surface of ['desktop', 'vscode'] as const) expect(paneCss(surface)).toContain('.pr-svg-fill{width:100%;min-width:0}');
  });

  it('a Button is no wider than its place, and a label too long is cut with an ellipsis', () => {
    for (const surface of ['desktop', 'terminal', 'vscode'] as const)
      expect(paneCss(surface)).toContain(
        '.pr-button{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis}\n.pr-button .pr-text{white-space:pre}',
      );
  });
});

describe('previewDocument', () => {
  it('a page with the stylesheet, the pane and an escaped title', () => {
    const page = previewDocument('x', 'desktop', 'light', '<Pane>');
    expect(page).toMatch(/^<!doctype html>/);
    expect(page).toContain('<title>&lt;Pane&gt;</title>');
    expect(page).toContain('<div class="pr-root pr-desktop pr-light">x</div>');
    expect(previewDocument('x', 'terminal')).toContain('<div class="pr-root pr-terminal pr-dark">x</div>');
  });
});
