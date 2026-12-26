// The pane's accessibility, by the checks of testing/a11y.ts over the tree each view draws and over the pieces screen,
// on a graphical table of elements and on the terminal's, which has no Svg. Each view adds its cases here.
import { stringsFor } from '@plan-relay/i18n';
import type { Dollar, Elements } from './mod-api';
import { IDEA_GLYPHS, TASK_GLYPHS } from './pane/glyphs';
import { phaseRing, planBar } from './pane/progress';
import type { Tab } from '@plan-relay/panel/model';
import { DEBOUNCE_MS, POLL_MS } from './refresh';
import { PANE_ID, registerPane } from './register';
import {
  actionProblems,
  clockProblems,
  colorless,
  colorOnlyProblems,
  hoverProblems,
  imageProblems,
  rowProblems,
  themeProblems,
} from './testing/a11y';
import { settle } from './testing/clock';
import { fakeDollar, fakeNext, fakeOn, PLAN, ROOT, smallPlan } from './testing/dollar';
import { memoryFs } from './testing/fs';
import { piecesScreen } from './testing/pieces-screen';
import { byKey, byType, fakeElements, nodeOf, press, terminalElements, textOf, type UiNode } from './testing/ui';

/** The module hooked with the fakes and its pane drawn once, the first read done. */
async function mounted(files: Record<string, string>) {
  const { on, hookOf } = fakeOn();
  registerPane(on, stringsFor('en'));
  const fake = fakeDollar({ fs: memoryFs(files) });
  const draw = async () =>
    nodeOf(await hookOf('ui.render')(fake.$, { surface: 'terminal', component: 'Pane', requestId: PANE_ID, props: {} }, fakeNext({}).next));
  await draw();
  await settle();
  return { ...fake, hookOf, draw };
}

/** From now on a file read never answers: the read in progress stays in progress. */
function hang($: Dollar): void {
  $.fs.read = () => new Promise<string>(() => undefined);
}

function allChecks(tree: UiNode): string[] {
  return [...actionProblems(tree), ...themeProblems(tree), ...imageProblems(tree), ...hoverProblems(tree), ...rowProblems(tree)];
}

const broken = { ...smallPlan(), [`${PLAN.replace('recipes', 'broken')}/plan.json`]: '{ not json' };

describe('the shell', () => {
  it('with a plan read: actions are keyed Buttons, colors are theme keys', async () => {
    const pane = await mounted(smallPlan());
    expect(allChecks(await pane.draw())).toEqual([]);
  });

  it('draws the same tree at 60, 98 and 144 columns: the width does not pick the structure', async () => {
    const pane = await mounted(twoPlans());
    const at = async (columns: number) =>
      JSON.stringify(
        nodeOf(
          await pane.hookOf('ui.render')(
            pane.$,
            { surface: 'desktop', component: 'Pane', requestId: PANE_ID, viewport: { columns, rows: 30 }, props: {} },
            fakeNext({}).next,
          ),
        ),
      );
    const narrow = await at(60);
    expect(await at(98)).toBe(narrow);
    expect(await at(144)).toBe(narrow);
  });

  it('with a plan that could not be read: the same, and the error reads without its color', async () => {
    const pane = await mounted(broken);
    const tree = await pane.draw();
    expect(allChecks(tree)).toEqual([]);
    expect(textOf(colorless(tree))).toContain('⚠');
  });

  it('while reading (the button pressed): the same', async () => {
    const pane = await mounted(smallPlan());
    hang(pane.$);
    press(await pane.draw(), 'refresh');
    await settle();
    const tree = await pane.draw();
    expect(textOf(tree)).toContain('Refreshing…');
    expect(allChecks(tree)).toEqual([]);
  });

  it('each state reads apart without color: each tab active, reading or not, a plan read or not', async () => {
    const states: Record<string, UiNode> = {};
    for (const tab of ['now', 'plans', 'ideas'] as Tab[]) {
      const pane = await mounted(broken);
      press(await pane.draw(), `tab-${tab}`);
      states[`tab ${tab}`] = await pane.draw();
      if (tab === 'plans') {
        hang(pane.$);
        press(states[`tab ${tab}`] as UiNode, 'refresh');
        await settle();
        states['plans, reading'] = await pane.draw();
      }
    }
    const healthy = await mounted(smallPlan());
    states['plans, all read'] = await healthy.draw();
    expect(colorOnlyProblems(states)).toEqual([]);
  });

  it('the glyphs of the states differ without color, as text', () => {
    const { Text } = fakeElements();
    const tasks = Object.fromEntries(
      Object.entries(TASK_GLYPHS).map(([g, glyph]) => [g, nodeOf(Text({ color: 'success', children: glyph }))]),
    );
    const ideas = Object.fromEntries(
      Object.entries(IDEA_GLYPHS).map(([s, glyph]) => [s, nodeOf(Text({ color: 'warning', children: glyph }))]),
    );
    expect([...colorOnlyProblems(tasks), ...colorOnlyProblems(ideas)]).toEqual([]);
  });

  it('the clock only polls: through open, events, the button, polls and close, no timer animates', async () => {
    const pane = await mounted(smallPlan());
    await pane.hookOf('turn.complete')(pane.$, {}, fakeNext({}).next);
    press(await pane.draw(), 'refresh');
    await pane.clock.advance(DEBOUNCE_MS);
    pane.fs.write(`${PLAN}/phase-0-base/F0-01-setup.md`, 'Status: in-progress\n');
    await pane.clock.advance(POLL_MS * 3);
    expect(clockProblems(pane.clock.timers)).toEqual([]);
    expect(pane.clock.timers.some((t) => t.kind === 'every')).toBe(true);
    await pane.hookOf('ui.close')(pane.$, { id: PANE_ID, origin: { kind: 'person' } }, fakeNext(undefined).next);
    expect(pane.clock.active()).toEqual([]);
  });
});

/** Two plans, with a task in progress, one waiting on you, one free and one waiting on the others. */
function twoPlans(): Record<string, string> {
  const other = PLAN.replace('recipes', 'garden');
  return {
    ...smallPlan(),
    [`${PLAN}/phase-0-base/F0-02-bake.md`]: 'Status: in-progress\nType: code\nTrack: base\nBlocked by: F0-01\n\n# F0-02 - Bake\n',
    [`${PLAN}/phase-0-base/F0-03-serve.md`]: 'Status: ready\nType: decision\nTrack: base\n\n# F0-03 - Serve\n',
    [`${PLAN}/phase-0-base/F0-04-eat.md`]: 'Status: ready\nType: code\nTrack: base\nBlocked by: F0-02\n\n# F0-04 - Eat\n',
    [`${other}/plan.json`]: '{"contract":1,"name":"garden","source":null,"created":"2026-11-13T15:00Z"}',
    [`${other}/phase-0-base/F0-01-dig.md`]: 'Status: ready\nType: code\nTrack: base\n\n# F0-01 - Dig\n',
  };
}

describe('the Now tab', () => {
  const nowTab = async (width: 'narrow' | 'wide') => {
    const pane = await mounted(twoPlans());
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await pane.hookOf('ui.render')(
          pane.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    press(await drawAt(), 'tab-now');
    return { pane, drawAt };
  };

  it.each(['narrow', 'wide'] as const)(
    '%s, open and with a section closed: actions are keyed Buttons, colors are theme keys',
    async (width) => {
      const { drawAt } = await nowTab(width);
      const plain = await drawAt();
      expect(textOf(plain)).toContain('Waiting on you');
      expect(allChecks(plain)).toEqual([]);
      const section = byType(plain, 'Button').find((b) => String(b.props.key).startsWith('section:'));
      press(plain, String(section?.props.key));
      expect(allChecks(await drawAt())).toEqual([]);
    },
  );

  it('each state reads apart without color: a section open and closed', async () => {
    const { pane, drawAt } = await nowTab('wide');
    const states: Record<string, UiNode> = { plain: await drawAt() };
    const section = byType(states.plain as UiNode, 'Button').find((b) => String(b.props.key).startsWith('section:'));
    press(states.plain as UiNode, String(section?.props.key));
    states['section closed'] = await drawAt();
    expect(pane.redraws.count).toBeGreaterThan(0);
    expect(colorOnlyProblems(states)).toEqual([]);
  });
});

describe('the cards that wait on you, in the Now tab', () => {
  /** Two plans with a decision and a human task waiting on you, and a plan that could not be read. */
  const owner = () => ({
    ...twoPlans(),
    ...broken,
    [`${PLAN}/phase-0-base/F0-05-keys.md`]:
      'Status: in-progress\nType: human\nTrack: base\n\n# F0-05 - Keys\n\n## Steps\n\n1. Make them.\n\n## Done when\n\n- [x] Made\n- [ ] Stored\n',
    [`${PLAN}/phase-0-base/F0-03-serve.md`]:
      'Status: ready\nType: decision\nTrack: base\n\n# F0-03 - Serve\n\n## Options\n\n- **Hot** (recommended): now.\n- **Cold**: later.\n',
  });

  it.each(['narrow', 'wide'] as const)('%s: no action to key, theme colors only, and the error reads without color', async (width) => {
    const pane = await mounted(owner());
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await pane.hookOf('ui.render')(
          pane.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    press(await drawAt(), 'tab-now');
    const tree = await drawAt();
    expect(textOf(tree)).toContain('F0-03 Serve');
    expect(textOf(tree)).toContain('F0-05 Keys');
    expect(textOf(colorless(byKey(tree, 'inbox') as UiNode))).toContain('⚠ broken');
    expect(allChecks(tree)).toEqual([]);
  });

  it('each state reads apart without color: empty, with cards, with a plan in error', async () => {
    const states: Record<string, UiNode> = {};
    for (const [name, files] of [
      ['empty', smallPlan()],
      ['cards', twoPlans()],
      ['error', owner()],
    ] as const) {
      const pane = await mounted(files);
      press(await pane.draw(), 'tab-now');
      states[name] = await pane.draw();
    }
    expect(colorOnlyProblems(states)).toEqual([]);
  });
});

describe('the Plans tab', () => {
  const plansTab = async (width: 'narrow' | 'wide') => {
    const pane = await mounted(twoPlans());
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await pane.hookOf('ui.render')(
          pane.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    return { pane, drawAt };
  };

  /** Collapsed, open by phase, open by state, with a chip on and with the advanced part open. */
  const states = async (width: 'narrow' | 'wide') => {
    const { drawAt } = await plansTab(width);
    const out: Record<string, UiNode> = { collapsed: await drawAt() };
    press(out.collapsed as UiNode, `card:${PLAN}`);
    out['by phase'] = await drawAt();
    press(out['by phase'], 'advanced');
    out['advanced open'] = await drawAt();
    press(out['advanced open'], 'view-status');
    out['by state'] = await drawAt();
    press(out['by state'], 'chip-owner');
    out.filtered = await drawAt();
    return out;
  };

  it.each(['narrow', 'wide'] as const)('%s, in every state: actions are keyed Buttons, colors are theme keys', async (width) => {
    const all = await states(width);
    expect(textOf(all['by phase'] as UiNode)).toContain('F0-03 Serve');
    expect(textOf(all.filtered as UiNode)).toContain('Clear filters');
    for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
  });

  it('each state reads apart without color', async () => {
    expect(colorOnlyProblems(await states('wide'))).toEqual([]);
  });
});

describe('the Dependencies section of an open plan card', () => {
  it('closed and open: actions are keyed Buttons, colors are theme keys, and the toggle reads without color', async () => {
    const pane = await mounted(twoPlans());
    press(await pane.draw(), `card:${PLAN}`);
    const closed = await pane.draw();
    press(closed, `graph-toggle:${PLAN}`);
    const open = await pane.draw();
    expect(byKey(open, `graph-body:${PLAN}`)).toBeDefined();
    expect(allChecks(closed)).toEqual([]);
    expect(allChecks(open)).toEqual([]);
    expect(colorOnlyProblems({ closed, open })).toEqual([]);
  });
});

describe('the forecast of an open plan card', () => {
  const sized = () => ({
    ...smallPlan(),
    [`${PLAN}/phase-0-base/F0-02-bake.md`]: 'Status: ready\nType: code\nSize: medium\nTrack: base\n\n# F0-02 - Bake\n',
  });

  it('closed and open: actions are keyed Buttons, colors are theme keys, and it reads without color', async () => {
    const pane = await mounted(sized());
    const closed = await pane.draw();
    press(closed, `card:${PLAN}`);
    const open = await pane.draw();
    expect(byKey(open, `forecast:${PLAN}`)).toBeDefined();
    expect(allChecks(open)).toEqual([]);
    expect(colorOnlyProblems({ closed, open })).toEqual([]);
  });
});

const ARCHIVED = `${ROOT}/agent_plans/_archive/gamma`;
const SUMMARY = [
  'Plan: gamma',
  'Started: 2026-11-01T10:00Z',
  'Finished: 2026-11-20T18:00Z',
  'Archived: 2026-11-21T09:00Z',
  'Phase 0: 2026-11-01T10:00Z 2026-11-10T12:00Z',
  'Tasks done: 9',
  'Tokens: 120000',
  'PR: https://example.com/pull/7',
  '',
  '# gamma',
  '',
  'The store landed.',
  '',
].join('\n');

/** A plan to archive and an archived one, besides the active plan. */
function withHistory(): Record<string, string> {
  const finished = PLAN.replace('recipes', 'finished');
  return {
    ...smallPlan(),
    [`${finished}/plan.json`]: '{"contract":1,"name":"finished","source":null,"created":"2026-11-13T15:00Z"}',
    [`${finished}/phase-0-base/F0-01-a.md`]: 'Status: done\nType: code\nTrack: base\n\n# F0-01 - A\n',
    [`${ARCHIVED}/plan.json`]: '{"contract":1,"name":"gamma","source":null,"created":"2026-11-01T10:00Z"}',
    [`${ARCHIVED}/SUMMARY.md`]: SUMMARY,
  };
}

describe('the History tab and the summary screen', () => {
  const history = async () => {
    const pane = await mounted(withHistory());
    press(await pane.draw(), 'tab-history');
    return pane;
  };

  it('the tab, with a plan to archive and an archived one: actions are keyed Buttons, colors are theme keys', async () => {
    const pane = await history();
    const tree = await pane.draw();
    expect(byKey(tree, 'history-card:archived')).toBeDefined();
    expect(allChecks(tree)).toEqual([]);
  });

  it('the summary screen and its way back pass every check, and differ from the list without color', async () => {
    const pane = await history();
    const list = await pane.draw();
    press(list, `history-line:${ARCHIVED}`);
    const summary = await pane.draw();
    expect(byKey(summary, 'summary')).toBeDefined();
    expect(byKey(summary, 'summary-back')).toBeDefined();
    expect(allChecks(summary)).toEqual([]);
    expect(colorOnlyProblems({ list, summary })).toEqual([]);
  });
});

describe('the task detail', () => {
  /** Plans with a task of each branch; the detail of each is drawn below its row in the by-state view, opened and closed by the row. */
  const details = async (width: 'narrow' | 'wide') => {
    const pane = await mounted(twoPlans());
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await pane.hookOf('ui.render')(
          pane.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    const first = await drawAt();
    press(first, `card:${PLAN}`);
    press(await drawAt(), 'advanced');
    press(await drawAt(), 'view-status');
    const out: Record<string, UiNode> = {};
    const list = await drawAt();
    const rows = byType(list, 'Button').filter((b) => String(b.props.key).startsWith(`task:${PLAN}:`));
    for (const row of rows.slice(0, 4)) {
      const key = row.props.key as string;
      press(await drawAt(), key);
      out[key] = await drawAt();
      press(out[key], key);
    }
    // Every one open at once, side by side.
    for (const row of rows.slice(0, 4)) press(await drawAt(), row.props.key as string);
    out['all open'] = await drawAt();
    return out;
  };

  it.each(['narrow', 'wide'] as const)('%s, each detail and all open: actions are keyed Buttons, colors are theme keys', async (width) => {
    const all = await details(width);
    expect(Object.keys(all).length).toBeGreaterThan(1);
    for (const tree of Object.values(all)) {
      expect(byType(tree, 'Box').some((b) => String(b.props.key).startsWith(`detail:${PLAN}:`))).toBe(true);
      expect(allChecks(tree)).toEqual([]);
    }
  });

  it('each detail reads apart without color', async () => {
    expect(colorOnlyProblems(await details('wide'))).toEqual([]);
  });
});

/** One idea of each state, the mapped one pointing at the plan that exists. */
function someIdeas(): Record<string, string> {
  const dir = `${ROOT}/agent_plans/_ideas`;
  return {
    ...twoPlans(),
    [`${dir}/a-open.md`]: 'Status: open\nOpen questions: 2\n\n# Open one\n',
    [`${dir}/b-refining.md`]: 'Status: refining\nOpen questions: 1\n\n# Refining one\n',
    [`${dir}/c-ready.md`]: 'Status: ready\nOpen questions: 0\n\n# Ready one\n',
    [`${dir}/d-mapped.md`]: 'Status: mapped\nPlan: agent_plans/recipes\n\n# Mapped one\n',
    [`${dir}/e-invalid.md`]: 'Status: nonsense\n\n# Invalid one\n',
  };
}

describe('the Ideas tab', () => {
  const ideasTab = async (width: 'narrow' | 'wide') => {
    const pane = await mounted(someIdeas());
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await pane.hookOf('ui.render')(
          pane.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    press(await drawAt(), 'tab-ideas');
    return { pane, drawAt };
  };

  /** The list, a section closed, the mapped one open, nothing found and the detail of an idea. */
  const states = async (width: 'narrow' | 'wide') => {
    const { drawAt } = await ideasTab(width);
    const out: Record<string, UiNode> = { list: await drawAt() };
    press(out.list as UiNode, 'ideas-section:mapped');
    out['mapped open'] = await drawAt();
    press(out['mapped open'], 'ideas-section:open');
    out['section closed'] = await drawAt();
    press(out['section closed'], 'ideas-section:open');
    const plain = await drawAt();
    (byKey(plain, 'search')?.props.onInput as (v: string) => void)('zzz');
    out['nothing found'] = await drawAt();
    (byKey(out['nothing found'], 'search')?.props.onInput as (v: string) => void)('');
    const again = await drawAt();
    press(again, byType(again, 'Button').find((b) => String(b.props.key).startsWith('idea:'))?.props.key as string);
    out.detail = await drawAt();
    return out;
  };

  it.each(['narrow', 'wide'] as const)(
    '%s, in every state and in the detail: actions are keyed Buttons, colors are theme keys',
    async (width) => {
      const all = await states(width);
      expect(textOf(all.list as UiNode)).toContain('Open one');
      expect(textOf(all['nothing found'] as UiNode)).toContain('No idea matches');
      expect(textOf(all.detail as UiNode)).toContain('Refine');
      for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
    },
  );

  it('each state reads apart without color', async () => {
    expect(colorOnlyProblems(await states('wide'))).toEqual([]);
  });
});

describe('the idea detail', () => {
  /** The detail of one idea of each state, each opened from its line and closed by pressing it again; the mapped idea whose plan exists goes to Plans instead. */
  const details = async (width: 'narrow' | 'wide') => {
    const pane = await mounted(someIdeas());
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await pane.hookOf('ui.render')(
          pane.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    press(await drawAt(), 'tab-ideas');
    press(await drawAt(), 'ideas-section:mapped');
    const rows = byType(await drawAt(), 'Button')
      .map((b) => String(b.props.key))
      .filter((k) => k.startsWith('idea:') && !k.includes('d-mapped'));
    const out: Record<string, UiNode> = {};
    for (const row of rows) {
      press(await drawAt(), row);
      const detail = await drawAt();
      out[textOf(byKey(detail, `idea-head:${row.slice('idea:'.length)}`) ?? '')] = detail;
      press(detail, row);
    }
    return out;
  };

  it.each(['narrow', 'wide'] as const)('%s, an idea of each state: actions are keyed Buttons, colors are theme keys', async (width) => {
    const all = await details(width);
    expect(Object.keys(all)).toHaveLength(4);
    for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
  });

  it('the detail of each state reads apart without color', async () => {
    expect(colorOnlyProblems(await details('wide'))).toEqual([]);
  });
});

/** The timers of the last pane a group drew, for the clock check over its actions. */
type Timers = ReturnType<typeof fakeDollar>['clock']['timers'];

describe('the action buttons and the inline confirmation', () => {
  let timers: Timers = [];
  const drawn = async (width: 'narrow' | 'wide', files: Record<string, string>, copied = true) => {
    const { on, hookOf } = fakeOn();
    registerPane(on, stringsFor('en'));
    const fake = fakeDollar({ fs: memoryFs(files), copied: copied ? { isCopied: true } : { isCopied: false, reason: 'no-clipboard' } });
    timers = fake.clock.timers;
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await hookOf('ui.render')(
          fake.$,
          { surface: 'terminal', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    await drawAt();
    await settle();
    return drawAt;
  };

  /** The open card's actions, a task's footer with the notice of a copy that failed, an idea's footer and its confirmation. */
  const states = async (width: 'narrow' | 'wide') => {
    const drawAt = await drawn(width, someIdeas(), false);
    const out: Record<string, UiNode> = {};
    press(await drawAt(), `card:${PLAN}`);
    out['card actions'] = await drawAt();
    press(out['card actions'], `task:${PLAN}:F0-01`);
    const task = await drawAt();
    press(task, `copy:${PLAN}:F0-01`);
    await settle();
    out['task actions, not copied'] = await drawAt();
    press(out['task actions, not copied'], 'tab-ideas');
    out['new idea'] = await drawAt();
    press(out['new idea'], `idea:${ROOT}/agent_plans/_ideas/a-open.md`);
    out['idea actions'] = await drawAt();
    press(out['idea actions'], `map:${ROOT}/agent_plans/_ideas/a-open.md`);
    await settle();
    out.confirmation = await drawAt();
    // Leave it, and draw once so the focus is handed back: what is confirmed, and where the focus returns, live in the
    // module, and the next pane (in this file or the next one the worker runs) must start without either.
    press(out.confirmation, `confirm-back:map:${ROOT}/agent_plans/_ideas/a-open.md`);
    await drawAt();
    return out;
  };

  it.each(['narrow', 'wide'] as const)('%s: the actions and the confirmation are keyed Buttons, colors are theme keys', async (width) => {
    const all = await states(width);
    expect(textOf(all['card actions'] as UiNode)).toContain('Run plan');
    expect(textOf(all['task actions, not copied'] as UiNode)).toContain('The command was not copied: no-clipboard');
    expect(textOf(all['new idea'] as UiNode)).toContain('New idea');
    expect(textOf(all['idea actions'] as UiNode)).toContain('Create tasks');
    expect(textOf(all.confirmation as UiNode)).toContain('Create anyway');
    expect(byKey(all.confirmation as UiNode, `confirm-back:map:${ROOT}/agent_plans/_ideas/a-open.md`)?.props.autoFocus).toBe(true);
    for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
  });

  it('each reads apart without color', async () => {
    expect(colorOnlyProblems(await states('wide'))).toEqual([]);
  });

  it('no timer animates through them: the clock only polls', async () => {
    await states('wide');
    expect(timers.some((t) => t.kind === 'every')).toBe(true);
    expect(clockProblems(timers)).toEqual([]);
  });
});

describe('the screen buttons on the Desktop', () => {
  /** The open card's actions on the Desktop, before and after View graph (its notice), narrow and wide. */
  const states = async (width: 'narrow' | 'wide') => {
    const { on, hookOf } = fakeOn();
    registerPane(on, stringsFor('en'));
    const fake = fakeDollar({ fs: memoryFs(someIdeas()) });
    const viewport = { columns: width === 'wide' ? 120 : 70, rows: 30 };
    const drawAt = async () =>
      nodeOf(
        await hookOf('ui.render')(
          fake.$,
          { surface: 'desktop', component: 'Pane', requestId: PANE_ID, viewport, props: {} },
          fakeNext({}).next,
        ),
      );
    await drawAt();
    await settle();
    const out: Record<string, UiNode> = {};
    press(await drawAt(), `menu:${PLAN}`);
    out['card actions'] = await drawAt();
    press(out['card actions'], `screen-graph:${PLAN}`);
    await settle();
    out['graph asked'] = await drawAt();
    return out;
  };

  it.each(['narrow', 'wide'] as const)('%s: View graph is a keyed Button with its text, its state is text', async (width) => {
    const all = await states(width);
    expect(byKey(all['card actions'] as UiNode, `screen-graph:${PLAN}`)?.props.label).toBe('View graph');
    expect(textOf(all['graph asked'] as UiNode)).toContain('Sent');
    for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
  });

  it('each reads apart without color', async () => {
    expect(colorOnlyProblems(await states('wide'))).toEqual([]);
  });
});

describe('the confirmations of Give up and Reopen', () => {
  let timers: Timers = [];
  const files = () => ({
    ...smallPlan(),
    [`${PLAN}/phase-0-base/F0-02-soup.md`]: 'Status: draft\nType: code\nBlocked by: F0-01\n\n# F0-02 - Soup\n',
    [`${PLAN}/phase-1-end/F1-01-cake.md`]: 'Status: abandoned\nType: code\nBlocked by: F0-01\nGiven up by: owner\n\n# F1-01 - Cake\n',
  });

  /** The give-up block as it opens, with a refused reason, and with the script's refusal; the reopen block. */
  const states = async () => {
    const { on, hookOf } = fakeOn();
    registerPane(on, stringsFor('en'));
    const fake = fakeDollar({ fs: memoryFs(files()), processed: { exitCode: 1, stdout: '', stderr: 'Another session holds the lock.' } });
    timers = fake.clock.timers;
    const draw = async () =>
      nodeOf(
        await hookOf('ui.render')(fake.$, { surface: 'terminal', component: 'Pane', requestId: PANE_ID, props: {} }, fakeNext({}).next),
      );
    await draw();
    await settle();
    const out: Record<string, UiNode> = {};
    const giveUp = `giveup:${PLAN}:F0-01`;
    press(await draw(), `card:${PLAN}`);
    press(await draw(), `task:${PLAN}:F0-01`);
    press(await draw(), giveUp);
    await settle();
    out['give up'] = await draw();
    press(out['give up'], `confirm-ok:${giveUp}`);
    out['give up, reason refused'] = await draw();
    (byKey(out['give up, reason refused'], 'giveup-reason:F0-01')?.props.onInput as (v: string) => void)('not needed');
    press(await draw(), `confirm-ok:${giveUp}`);
    await settle();
    out['give up, script refused'] = await draw();
    press(out['give up, script refused'], `confirm-back:${giveUp}`);
    press(await draw(), `phase:${PLAN}:@abandoned`);
    press(await draw(), `phase:${PLAN}:phase-1-end`);
    press(await draw(), `task:${PLAN}:F1-01`);
    press(await draw(), `reopen:${PLAN}:F1-01`);
    await settle();
    out.reopen = await draw();
    // Leave it, and draw once: the next pane must start with no confirmation and no focus to hand back.
    press(out.reopen, `confirm-back:reopen:${PLAN}:F1-01`);
    await draw();
    return out;
  };

  it('are keyed Buttons with the reason an Input, colors are theme keys, the reason or «Go back» focused', async () => {
    const all = await states();
    expect(textOf(all['give up'] as UiNode)).toContain('Giving up F0-01 abandons 2 tasks');
    expect(textOf(all['give up, reason refused'] as UiNode)).toContain('The reason is not valid.');
    expect(textOf(all['give up, script refused'] as UiNode)).toContain('Another session holds the lock.');
    expect(textOf(all.reopen as UiNode)).toContain('Reopen F1-01?');
    expect(byKey(all['give up'] as UiNode, 'giveup-reason:F0-01')?.props.autoFocus).toBe(true);
    expect(byKey(all.reopen as UiNode, `confirm-back:reopen:${PLAN}:F1-01`)?.props.autoFocus).toBe(true);
    for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
  });

  it('each reads apart without color', async () => {
    expect(colorOnlyProblems(await states())).toEqual([]);
  });

  it('no timer animates through them: the clock only polls', async () => {
    await states();
    expect(timers.some((t) => t.kind === 'every')).toBe(true);
    expect(clockProblems(timers)).toEqual([]);
  });
});

describe('the confirmations of Delete plan and Delete and map again', () => {
  let timers: Timers = [];
  const IDEA = `${ROOT}/agent_plans/_ideas/c-ready.md`;
  const files = () => ({
    ...someIdeas(),
    [`${PLAN}/plan.json`]: '{"contract":1,"name":"recipes","source":"agent_plans/_ideas/c-ready.md","created":"2026-11-13T15:00Z"}',
    [`${PLAN}/task.sh`]: '#!/bin/sh\n# scripts_version: 23\n',
  });

  /** The delete block (strong: a task in progress), with the refusal of old scripts; the delete-and-map block. */
  const states = async () => {
    const { on, hookOf } = fakeOn();
    registerPane(on, stringsFor('en'));
    const fake = fakeDollar({ fs: memoryFs(files()), processed: { exitCode: 1, stdout: '', stderr: 'Unknown action: trash' } });
    timers = fake.clock.timers;
    const draw = async () =>
      nodeOf(
        await hookOf('ui.render')(fake.$, { surface: 'terminal', component: 'Pane', requestId: PANE_ID, props: {} }, fakeNext({}).next),
      );
    await draw();
    await settle();
    const out: Record<string, UiNode> = {};
    const remove = `delete:${PLAN}`;
    press(await draw(), `menu:${PLAN}`);
    press(await draw(), `delete-plan:${PLAN}`);
    await settle();
    out.delete = await draw();
    press(out.delete, `confirm-ok:${remove}`);
    await settle();
    out['delete, old scripts'] = await draw();
    press(out['delete, old scripts'], `confirm-back:${remove}`);
    press(await draw(), 'tab-ideas');
    press(await draw(), `idea:${IDEA}`);
    press(await draw(), `map:${IDEA}`);
    await settle();
    out['delete and map'] = await draw();
    // Leave it, and draw once: the next pane must start with no confirmation and no focus to hand back.
    press(out['delete and map'], `confirm-back:delete-and-map:${IDEA}`);
    await draw();
    return out;
  };

  it('are keyed Buttons, colors are theme keys, «Go back» focused', async () => {
    const all = await states();
    expect(textOf(all.delete as UiNode)).toContain('Warning: the plan has 1 task in progress.');
    expect(textOf(all['delete, old scripts'] as UiNode)).toContain("This plan's scripts are older than Delete.");
    expect(textOf(all['delete and map'] as UiNode)).toContain('Open the existing one');
    expect(byKey(all.delete as UiNode, `confirm-back:delete:${PLAN}`)?.props.autoFocus).toBe(true);
    expect(byKey(all['delete and map'] as UiNode, `confirm-back:delete-and-map:${IDEA}`)?.props.autoFocus).toBe(true);
    for (const tree of Object.values(all)) expect(allChecks(tree)).toEqual([]);
  });

  it('each reads apart without color', async () => {
    expect(colorOnlyProblems(await states())).toEqual([]);
  });

  it('no timer animates through them: the clock only polls', async () => {
    await states();
    expect(timers.some((t) => t.kind === 'every')).toBe(true);
    expect(clockProblems(timers)).toEqual([]);
  });
});

describe('every tab, on a graphical table and on the terminal one', () => {
  it.each(['desktop', 'terminal'] as const)('%s: each tab passes every check', async (surface) => {
    const { on, hookOf } = fakeOn();
    registerPane(on, stringsFor('en'));
    const fake = fakeDollar({ fs: memoryFs(someIdeas()) });
    const draw = async () =>
      nodeOf(
        await hookOf('ui.render')(
          fake.$,
          { surface, component: 'Pane', requestId: PANE_ID, viewport: { columns: 98, rows: 30 }, props: {} },
          fakeNext({}).next,
        ),
      );
    await draw();
    await settle();
    for (const tab of ['now', 'ideas', 'plans'] as Tab[]) {
      press(await draw(), `tab-${tab}`);
      const tree = await draw();
      expect(byKey(tree, `tab-${tab}`)).toBeDefined();
      expect(allChecks(tree)).toEqual([]);
    }
  });
});

describe('the pieces screen', () => {
  const tables = { graphic: fakeElements(), terminal: terminalElements() };

  it.each(['graphic', 'terminal'] as const)('%s table: every check passes', (table) => {
    const tree = nodeOf(piecesScreen(tables[table], () => undefined));
    expect(byType(tree, 'Svg').length > 0).toBe(table === 'graphic');
    expect(allChecks(tree)).toEqual([]);
  });

  it.each(['graphic', 'terminal'] as const)('%s table: the progress of none, part and all done reads apart without color', (table) => {
    const tree = nodeOf(piecesScreen(tables[table], () => undefined));
    const states = (prefix: string) => Object.fromEntries(['none', 'part', 'all'].map((k) => [k, byKey(tree, `${prefix}:${k}`) as UiNode]));
    expect([...colorOnlyProblems(states('bar')), ...colorOnlyProblems(states('ring'))]).toEqual([]);
  });

  it('falls back to text on the terminal: no Svg, and the ring keeps its glyph and count, the bar its numbers', () => {
    const x = stringsFor('en');
    const ring = { key: 'ring', done: 2, total: 4, glyph: TASK_GLYPHS['in-progress'] };
    const bar = { key: 'bar', counts: { done: 2, available: 2 }, done: 2, total: 4, pct: 50, text: x.t('panel.progress', 50, 2, 4) };
    const both = (el: Elements) => nodeOf(el.Box({ flexDirection: 'column', children: [phaseRing(el, x, ring), planBar(el, x, bar)] }));
    const graphic = both(tables.graphic);
    const terminal = both(tables.terminal);
    expect(byType(graphic, 'Svg')).toHaveLength(2);
    expect(byType(terminal, 'Svg')).toEqual([]);
    expect(textOf(byKey(terminal, 'ring') as UiNode)).toBe(`${TASK_GLYPHS['in-progress']}2/4`);
    expect(textOf(byKey(terminal, 'bar') as UiNode)).toBe('50% · 2/4');
    expect(allChecks(terminal)).toEqual([]);
  });
});

describe('the checks themselves', () => {
  const { Box, Text, Button } = fakeElements();
  const onPress = () => undefined;

  it('flag a Button without key, text or onPress, a shared key, a Button hidden until hover and an action off a Button', () => {
    const tree = nodeOf(
      Box({
        children: [
          Button({ label: 'a', onPress }),
          Button({ key: 'k', label: '', onPress }),
          Button({ key: 'k', label: 'b', onPress }),
          Box({ key: 'h', display: 'none', children: [Button({ key: 'hidden', label: 'c', onPress })] }),
          nodeOf({ type: 'Text', props: { onPress }, children: ['d'] }),
        ],
      }),
    );
    expect(actionProblems(tree)).toEqual([
      'Button: no key',
      'Button#k: no text',
      'Button#hidden: inside a Box shown only on hover',
      'Text: an action that is not a Button',
      'Button#k: key used 2 times',
    ]);
  });

  it('flag a hex color, and states told apart only by color', () => {
    expect(themeProblems(nodeOf(Text({ color: '#ff0000', children: 'x' })))).toEqual(['Text: color #ff0000 is not a theme key']);
    const ok = nodeOf(Text({ color: 'success', children: 'state' }));
    const failed = nodeOf(Text({ color: 'error', children: 'state' }));
    expect(colorOnlyProblems({ ok, failed })).toEqual(['ok and failed: the same text without color']);
  });

  it('let the card’s translucent background through, and only as a background', () => {
    expect(themeProblems(nodeOf(Box({ backgroundColor: '#8881', children: 'x' })))).toEqual([]);
    expect(themeProblems(nodeOf(Box({ backgroundColor: '#8882', children: 'x' })))).toEqual([
      'Box: backgroundColor #8882 is not a theme key',
    ]);
    expect(themeProblems(nodeOf(Text({ color: '#8881', children: 'x' })))).toEqual(['Text: color #8881 is not a theme key']);
  });

  it('let the two raw grays through only as the background of a Box, the lit one also under hover', () => {
    expect(
      themeProblems(nodeOf(Box({ key: 'line:a', hover: { backgroundColor: '#8883' }, backgroundColor: '#8883', children: 'x' }))),
    ).toEqual([]);
    expect(themeProblems(nodeOf(Text({ backgroundColor: '#8881', children: 'x' })))).toEqual([
      'Text: backgroundColor #8881 is not a theme key',
    ]);
    expect(themeProblems(nodeOf(Box({ borderColor: '#8881', children: 'x' })))).toEqual(['Box: borderColor #8881 is not a theme key']);
    expect(themeProblems(nodeOf(Box({ key: 'line:b', hover: { backgroundColor: '#ff0000' }, children: 'x' })))).toEqual([
      'Box#line:b: hover backgroundColor #ff0000 is not a theme key',
    ]);
    expect(themeProblems(nodeOf(Box({ key: 'k', children: [Text({ hover: { color: '#8883' }, children: 'x' })] })))).toEqual([
      'Text: hover color #8883 is not a theme key',
    ]);
  });

  it('let raw colors through inside the source of an Svg, which draws as an image', () => {
    const { Svg } = fakeElements();
    const source = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#7fb685"/></svg>';
    expect(themeProblems(nodeOf(Svg({ source, alt: 'all done', width: 4, height: 4 })))).toEqual([]);
  });

  it('flag an Svg without a text alternative', () => {
    const { Svg } = fakeElements();
    const source = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    expect(imageProblems(nodeOf(Svg({ source, alt: '3 of 5 done', width: 4, height: 4 })))).toEqual([]);
    expect(
      imageProblems(
        nodeOf(Box({ children: [Svg({ key: 'blank', source, alt: '  ', width: 4, height: 4 }), Svg({ source, width: 4, height: 4 })] })),
      ),
    ).toEqual(['Svg#blank: no alt', 'Svg: no alt']);
  });

  it('flag a Box revealed on hover that has a key, which the engine refuses', () => {
    const reveal = (key?: string) =>
      Box({ ...(key === undefined ? {} : { key }), display: 'none', hover: { display: 'flex' }, children: [Text({ children: 'Open ›' })] });
    expect(hoverProblems(nodeOf(Box({ key: 'line:a', children: [reveal()] })))).toEqual([]);
    expect(hoverProblems(nodeOf(Box({ key: 'line:a', children: [reveal('open')] })))).toEqual([
      'Box#open: revealed on hover and keyed, which the engine refuses',
    ]);
  });

  it('let a Box revealed on hover hold decoration, never a Button', () => {
    const line = (child: UiNode) =>
      nodeOf(
        Box({
          key: 'line:t',
          children: [
            Button({ key: 't', plain: true, label: 'F1-01 Task', onPress }),
            Box({ display: 'none', hover: { display: 'flex' }, children: [child] }),
          ],
        }),
      );
    expect(actionProblems(line(nodeOf(Text({ color: 'claude', children: 'Open ›' }))))).toEqual([]);
    expect(actionProblems(line(nodeOf(Button({ key: 'open', label: 'Open ›', onPress }))))).toEqual([
      'Button#open: inside a Box shown only on hover',
    ]);
  });

  it('flag a task or section line with other than one Button: one Tab stop per line', () => {
    const line = (children: UiNode[]) => nodeOf(Box({ children: [Box({ key: 'line:t', children })] }));
    const button = (key: string) => nodeOf(Button({ key, plain: true, label: key, onPress }));
    expect(rowProblems(line([button('t'), nodeOf(Text({ children: '2/5' }))]))).toEqual([]);
    expect(rowProblems(line([button('t'), button('u')]))).toEqual(['Box#line:t: 2 Tab stops in one line, not one Button']);
    expect(rowProblems(line([nodeOf(Text({ children: 'F1-01' }))]))).toEqual(['Box#line:t: 0 Tab stops in one line, not one Button']);
    expect(rowProblems(line([button('t'), nodeOf({ type: 'Input', props: { key: 'i' }, children: [] })]))).toEqual([
      'Box#line:t: 2 Tab stops in one line, not one Button',
    ]);
  });

  it('flag a timer that animates and two polls at once', () => {
    expect(
      clockProblems([
        { kind: 'every', ms: 100, cancelled: false },
        { kind: 'every', ms: POLL_MS, cancelled: false },
        { kind: 'after', ms: 16, cancelled: true },
      ]),
    ).toEqual([
      'every 100 ms: a repeating timer other than the poll',
      'after 16 ms: a one-shot timer other than the debounce',
      '2 polls running at once',
    ]);
  });
});
