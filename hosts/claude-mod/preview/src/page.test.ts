import { realpathSync } from 'node:fs';
import { fakeClock } from '../../src/testing/clock';
import { callsHtml, DEFAULT_VIEW, frame, parseView, previewPage } from './page';
import { folderFs } from './server/server';
import { PreviewSession, type Call } from './session';

const ROOT = realpathSync('fixtures/demo-project');

const from = (values: Record<string, unknown>) => parseView((name) => values[name]);

describe('parseView', () => {
  it('takes a known surface and theme and a width in range, from text or a number', () => {
    expect(from({ surface: 'terminal', columns: '112', theme: 'light' })).toEqual({ surface: 'terminal', columns: 112, theme: 'light' });
    expect(from({ surface: 'vscode', columns: 60 })).toEqual({ surface: 'vscode', columns: 60, theme: 'dark' });
  });

  it('falls back to the default on anything else', () => {
    expect(from({})).toEqual(DEFAULT_VIEW);
    expect(from({ surface: 'watch', columns: '9999', theme: 'sepia' })).toEqual(DEFAULT_VIEW);
    for (const columns of ['', '1e2', '12.5', ' 80', 10, 401, 72.5, null]) expect(from({ columns }).columns).toBe(98);
  });

  it('takes the pieces screen, and draws the pane for any other screen', () => {
    expect(from({ screen: 'pieces', surface: 'terminal' })).toEqual({ ...DEFAULT_VIEW, surface: 'terminal', screen: 'pieces' });
    for (const screen of ['pane', 'Pieces', '', 1]) expect(from({ screen })).toEqual(DEFAULT_VIEW);
  });
});

describe('callsHtml', () => {
  it('says there is no call yet', () => {
    expect(callsHtml([])).toContain('No call yet');
  });

  it('lists the newest first: a waiting call with its answers, an answered one and a copy with theirs, all escaped', () => {
    const calls: Call[] = [
      { id: 1, kind: 'command.run', text: '/plan-relay:plan <x>', answer: 'refused' },
      { id: 2, kind: 'ui.copy', text: 'copied & kept', answer: 'copied' },
      { id: 3, kind: 'prompt.submit', text: 'Show the graph', answer: undefined },
      { id: 4, kind: 'process.run', text: 'sh task.sh', answer: undefined },
    ];
    const html = callsHtml(calls);
    expect(html.indexOf('sh task.sh')).toBeLessThan(html.indexOf('Show the graph'));
    expect(html).toContain('<code>/plan-relay:plan &lt;x&gt;</code><span class="pv-answer">refused</span>');
    expect(html).toContain('copied &amp; kept</code><span class="pv-answer">copied</span>');
    expect(html).toContain('<button type="button" data-call="3" data-outcome="ok">taken</button>');
    expect(html).toContain('<button type="button" data-call="3" data-outcome="fail">dropped</button>');
    expect(html).toContain('data-call="4" data-outcome="fail">exit 1</button>');
  });
});

describe('previewPage', () => {
  it('has the bar with the view chosen, the pane at its width, the strip and the one script, under its nonce', async () => {
    const session = new PreviewSession({ fs: folderFs(ROOT), root: ROOT, clock: fakeClock(0).clock });
    session.tree(DEFAULT_VIEW);
    while (session.version === 0) await new Promise((done) => setTimeout(done, 5));
    const view = { surface: 'terminal' as const, columns: 90, theme: 'light' as const };
    const html = previewPage(session, view, '/home/dev/<project>', 'n"once');
    expect(html).toContain('<option value="terminal" selected>Terminal</option>');
    expect(html).toContain('<option value="90" selected>90</option>');
    expect(html).toContain('<option value="light" selected>light</option>');
    expect(html).toContain('<span>/home/dev/&lt;project&gt;</span>');
    expect(html).toContain('<main id="pv-pane" tabindex="0" style="width:90ch"><div class="pr-root pr-terminal pr-light">');
    expect(html).toContain('<body class="pv-light" data-view="{&quot;surface&quot;:&quot;terminal&quot;');
    expect(html).toContain('No call yet');
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('<script nonce="n&quot;once">');

    const shown = previewPage(session, DEFAULT_VIEW, '/home/dev/project', 'n');
    expect(shown).toContain('<option value="98" selected>98</option>');
    for (const width of [60, 144]) expect(shown).toContain(`<option value="${width}">${width}</option>`);
    expect(shown).not.toContain('<option value="90"');
    expect(frame(session, DEFAULT_VIEW)).toMatchObject({ version: session.version, calls: callsHtml([]) });
    expect(shown).toContain('<option value="pane" selected>Pane</option>');
  });

  it('offers the pieces screen in the bar, keeps it in the view it sends, and draws it', () => {
    const session = new PreviewSession({ fs: folderFs(ROOT), root: ROOT, clock: fakeClock(0).clock });
    const html = previewPage(session, { ...DEFAULT_VIEW, screen: 'pieces' }, '/home/dev/project', 'n');
    expect(html).toContain('<option value="pieces" selected>Pieces</option>');
    expect(html).toContain('&quot;screen&quot;:&quot;pieces&quot;');
    expect(html).toContain('data-key="card:rows"');
  });
});
