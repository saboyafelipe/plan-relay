// @vitest-environment happy-dom
import { stringsFor } from '@plan-relay/i18n';
import { historyBody } from './render-history';
import type { HistoryInput } from './input';
import type { PlanView } from './view';
import { elementOf, parseHtml } from './testing/panel-dom';

const x = stringsFor('en');

function entry(over: Partial<HistoryInput> = {}, pr: string | null = null): HistoryInput {
  return {
    folder: 'agent_plans/_archive/demo',
    name: 'demo',
    summary: {
      plan: 'demo',
      started: '2026-01-01T00:00Z',
      finished: '2026-01-01T10:00Z',
      archived: '2026-01-02T00:00Z',
      phases: [{ phase: 0, started: '2026-01-01T00:00Z', finished: '2026-01-01T05:00Z' }],
      tasksDone: 3,
      tasksCancelled: 1,
      tasksAbandoned: 0,
      subtasks: 0,
      escalations: 0,
      runs: 1,
      tokens: 1200,
      pr,
    },
    narrative: 'It shipped.',
    ...over,
  };
}

const done: PlanView = {
  id: '/p/"x"',
  name: 'finished<b>',
  pct: 100,
  done: 1,
  total: 1,
  phases: [],
  tasks: [],
  parallel: [],
  state: 'done',
};

describe('historyBody', () => {
  it('says so when there is nothing', () => {
    const html = historyBody({ plans: [], history: [] }, x);
    expect(html).toContain('No finished plan yet.');
  });

  it('draws «Archive» with the action and the plan, escaped', () => {
    const html = historyBody({ plans: [done], history: [] }, x);
    const b = elementOf(html, '[data-action="archive-plan"]');
    expect(b.getAttribute('data-plan')).toBe('/p/"x"');
    expect(html).toContain('Done, to archive (1)');
    expect(html).toContain('finished&lt;b&gt;');
  });

  it('draws a card per archived plan that opens the summary', () => {
    const html = historyBody({ plans: [], history: [entry()] }, x);
    expect(elementOf(html, '[data-action="open-summary"]').getAttribute('data-plan')).toBe('agent_plans/_archive/demo');
    expect(html).toContain('hc-seg');
    expect(html).not.toContain('<a ');
  });

  it('draws the phases band in SVG attributes, since the panel CSP drops inline styles', () => {
    const html = historyBody({ plans: [], history: [entry()], summary: 'agent_plans/_archive/demo' }, x);
    expect(html).not.toContain('style=');
    const bands = parseHtml(html).querySelectorAll('svg.hc-band');
    // The card and the summary screen.
    expect(bands).toHaveLength(2);
    const band = bands[0] as Element;
    expect(band.getAttribute('viewBox')).toBe('0 0 100 8');
    expect(band.getAttribute('preserveAspectRatio')).toBe('none');
    expect(band.getAttribute('aria-label')).toBe(x.t('history.phases'));
    // Phase 0 runs the first 5 of the plan's 10 hours: from 0, half the width.
    const seg = band.querySelector('rect.hc-seg') as Element;
    expect([seg.getAttribute('x'), seg.getAttribute('width')]).toEqual(['0', '50']);
    expect(seg.querySelector('title')?.textContent).toContain('2026-01-01 05:00 UTC');
  });

  it('writes the tokens with the grouping of the language, on the card and on the summary', () => {
    const html = historyBody({ plans: [], history: [entry()], summary: 'agent_plans/_archive/demo' }, x);
    const tokens = x.t('history.tokens', '1,200');
    expect(parseHtml(html).querySelector('.hc-stats')?.textContent).toContain(tokens);
    expect(parseHtml(html).querySelector('.hs-counts')?.textContent).toContain(tokens);
    expect(html).not.toContain(x.t('history.tokens', 1200));
  });

  it('links the PR only for an http(s) URL', () => {
    const ok = historyBody({ plans: [], history: [entry({}, 'https://github.com/o/r/pull/1')] }, x);
    expect(parseHtml(ok).querySelector('a.hc-pr')?.getAttribute('href')).toBe('https://github.com/o/r/pull/1');
    const bad = historyBody({ plans: [], history: [entry({}, 'javascript:alert(1)')] }, x);
    expect(parseHtml(bad).querySelector('a')).toBeNull();
  });

  it('shows the summary screen with the narrative as escaped preformatted text', () => {
    const html = historyBody(
      { plans: [], history: [entry({ narrative: '<script>alert(1)</script> **bold**' })], summary: 'agent_plans/_archive/demo' },
      x,
    );
    expect(html).toContain('<pre class="hs-text">&lt;script&gt;alert(1)&lt;/script&gt; **bold**</pre>');
    expect(html).not.toContain('<script>');
    expect(elementOf(html, 'dialog [data-action="close-summary"]')).toBeTruthy();
  });

  it('shows a placeholder when the narrative is empty, and no screen for an unknown folder', () => {
    expect(historyBody({ plans: [], history: [entry({ narrative: '' })], summary: 'agent_plans/_archive/demo' }, x)).toContain(
      'The summary has no text yet.',
    );
    expect(historyBody({ plans: [], history: [entry()], summary: 'nope' }, x)).not.toContain('<dialog');
  });
});
