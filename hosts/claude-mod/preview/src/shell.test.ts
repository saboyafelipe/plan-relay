// The pane's real tree, drawn by the preview: whatever markup the plans carry in their names, titles and options reaches
// the page as text, never as an element.
import { stringsFor } from '@plan-relay/i18n';
import { ideasView, planView, type StatusMessage } from '@plan-relay/panel/model';
import { largePlan } from '@plan-relay/panel/testing';
import { parseOwnerTask } from '@plan-relay/reader';
import { inboxMessage } from '../../src/data/inbox';
import { shell, type ShellActions } from '../../src/pane/shell';
import { PaneStates } from '../../src/pane/state';
import { fakeAgent } from '../../src/testing/agent';
import { fakeElements, nodeOf } from '../../src/testing/ui';
import { renderPane } from './render';

const x = stringsFor('en');
const WHEN = new Date(2026, 10, 17, 9, 5);
const FOLDER = '/home/dev/project/agent_plans/receitas';
const SVG = '<svg onload="alert(1)"><circle r="4"/></svg>';
const SCRIPT = '<script>alert(2)</script>';
const IMG = '<img src=x onerror=alert(3)>';
/**
 * The tags the renderer itself writes for the pane's elements, a Markdown's formatting among them (the options of a
 * decision are Markdown): any other came from the data.
 */
const RENDERED = ['div', 'span', 'button', 'input', 'select', 'option', 'style', 'p', 'strong', 'em', 'code', 'ol', 'ul', 'li', 'a'];

function status(): StatusMessage {
  const plan = planView({ folder: FOLDER, name: `receitas ${SVG}`, status: largePlan() }, WHEN, x);
  const ideas = ideasView(
    [
      { file: 'a.md', slug: 'a', title: `Idea ${SCRIPT}`, status: 'open', openQuestions: 1, plan: null },
      { file: 'b.md', slug: 'b', title: `**Bold** ${IMG}`, status: 'refining', openQuestions: 0, plan: null },
    ],
    [],
  );
  return { type: 'status', plans: [plan], updated: '09:05', ideas };
}

function draw(tab: 'now' | 'plans' | 'ideas') {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  const actions: ShellActions = {
    selectTab: (t) => panes.selectTab('p', t),
    refresh: () => undefined,
    act: (transition) => panes.change('p', transition),
    agent: fakeAgent(),
  };
  const decision = parseOwnerTask(
    `Status: ready\nType: decision\n\n# F0-01 - Pick ${SVG}\n\n## Goal\n\nChoose ${SCRIPT}.\n\n## Options\n\n- **Keep ${IMG}** (recommended): cheap.\n- **Drop**: less.\n`,
    { id: 'F0-01', file: 'phase-0/F0-01-pick.md' },
  );
  panes.status(status(), inboxMessage([{ name: 'receitas', folder: FOLDER, items: [decision] }], x));
  panes.selectTab('p', tab);
  return nodeOf(shell(fakeElements(), panes.of('p'), x, actions, panes.inboxRead()));
}

describe('the preview of the real pane', () => {
  for (const tab of ['now', 'plans', 'ideas'] as const) {
    for (const surface of ['desktop', 'terminal'] as const) {
      it(`${tab} on the ${surface}: no markup from the data`, () => {
        // The pane's own figures (the progress bar) draw as an image built from numbers only: not data.
        const html = renderPane(draw(tab), surface).replace(/<img class="pr-svg[ "][^>]*>/g, '');
        const tags = new Set([...html.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]));
        expect([...tags].filter((t) => !RENDERED.includes(t ?? ''))).toEqual([]);
      });
    }
  }

  it('the data shows as escaped text', () => {
    const plans = renderPane(draw('plans'), 'desktop');
    expect(plans).toContain('&lt;svg onload=&quot;alert(1)&quot;&gt;');
    const ideas = renderPane(draw('ideas'), 'desktop');
    expect(ideas).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
  });
});
