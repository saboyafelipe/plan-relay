// The drawing test: each screen of the pane, drawn by the preview for an example plan on each surface, against a
// reference file kept in the repository (hosts/claude-mod/preview/drawings/). A change of drawing shows in the pull
// request's diff; a change nobody meant fails here. It runs apart from `npm test` (vitest.drawing.config.mts), as
// `npm run test:drawing`; `npm run test:drawing -- -u` rewrites the references, only when the new drawing is the point.
//
// The references must not change on their own: the clock is still, the time zone is UTC, the language is English, and
// the plans are read from memory under a neutral root, never from a folder of the machine.
import { existsSync, readdirSync } from 'node:fs';
import { fakeClock } from '../../src/testing/clock';
import { memoryFs } from '../../src/testing/fs';
import { WORKFLOW_JOURNAL } from '../../src/testing/workflow-journal';
import type { TreeNode } from './render';
import { PreviewSession, type Screen, type View } from './session';

process.env.TZ = 'UTC';

const ROOT = '/home/dev/project';
const PLAN = `${ROOT}/agent_plans/recipes`;
const IDEAS = `${ROOT}/agent_plans/_ideas`;
const ARCHIVE = `${ROOT}/agent_plans/_archive`;
const SOUP = `${ROOT}/agent_plans/soup`;
/** 2026-11-17 09:05 UTC. */
const NOW = Date.UTC(2026, 10, 17, 9, 5);

const UPDATE = 'If the new drawing is the intent of the change, rewrite the references with `npm run test:drawing -- -u`.';

/** A plan with a task done, one in progress, a decision and a human task waiting on you, one free and one blocked; ideas of each state; a last run. */
function files(): Record<string, string> {
  return {
    [`${PLAN}/plan.json`]: '{"contract":1,"name":"recipes","source":"agent_plans/_ideas/d-mapped.md","created":"2026-11-13T15:00Z"}',
    [`${PLAN}/phase-0-base/F0-01-setup.md`]:
      'Status: done\nType: code\nTrack: base\nTier: junior\nStarted: 2026-11-16T10:00Z\nFinished: 2026-11-16T11:30Z\n\n# F0-01 - Setup\n\n## Goal\n\nThe folders and the build.\n',
    [`${PLAN}/phase-0-base/F0-02-bake.md`]:
      'Status: in-progress\nType: code\nTrack: base\nTier: mid\nBlocked by: F0-01\nStarted: 2026-11-17T07:35Z\n\n# F0-02 - Bake\n\n## Goal\n\nThe oven at the right heat.\n\n## Done when\n\n- [x] Hot\n- [ ] Baked\n\n## Log\n\n### 2026-11-17 — session 1\n- Done: preheated.\n- Next step: put the tray in.\n',
    [`${PLAN}/phase-0-base/F0-03-serve.md`]:
      'Status: ready\nType: decision\nTrack: base\nTier: senior\n\n# F0-03 - Serve\n\n## Options\n\n- **Hot** (recommended): now.\n- **Cold**: later.\n\nRecommendation: Hot, it is ready.\n',
    [`${PLAN}/phase-0-base/F0-04-keys.md`]:
      'Status: in-progress\nType: human\nTrack: base\nStarted: 2026-11-17T08:00Z\n\n# F0-04 - Keys\n\n## Steps\n\n1. Make them.\n\n## Done when\n\n- [x] Made\n- [ ] Stored\n',
    [`${PLAN}/phase-1-table/F1-01-plates.md`]: 'Status: ready\nType: code\nTrack: table\nTier: junior\n\n# F1-01 - Plates\n',
    [`${PLAN}/phase-1-table/F1-02-eat.md`]:
      'Status: ready\nType: code\nTrack: table\nTier: mid\nBlocked by: F0-02, F1-01\n\n# F1-02 - Eat\n',
    [`${PLAN}/notes/run-2026-12-04.md`]: WORKFLOW_JOURNAL,
    [`${IDEAS}/a-open.md`]: 'Status: open\nOpen questions: 2\n\n# Open one\n',
    [`${IDEAS}/b-refining.md`]: 'Status: refining\nOpen questions: 1\n\n# Refining one\n',
    [`${IDEAS}/c-ready.md`]: 'Status: ready\nOpen questions: 0\n\n# Ready one\n',
    [`${IDEAS}/d-mapped.md`]: 'Status: mapped\nPlan: agent_plans/recipes\n\n# Mapped one\n',
  };
}

const SUMMARY = [
  'Plan: bread',
  'Started: 2026-11-01T10:00Z',
  'Finished: 2026-11-10T18:00Z',
  'Archived: 2026-11-11T09:00Z',
  'Phase 0: 2026-11-01T10:00Z 2026-11-05T12:00Z',
  'Phase 1: 2026-11-05T12:00Z 2026-11-10T18:00Z',
  'Tasks done: 9',
  'Tasks cancelled: 1',
  'Tasks abandoned: 0',
  'Subtasks: 2',
  'Escalations: 1',
  'Runs: 3',
  'Tokens: 120000',
  'PR: https://example.com/pull/7',
  '',
  '# bread',
  '',
  'The loaf landed.',
  '',
].join('\n');

/** An archived plan with its summary, and a finished plan still waiting to be archived. */
const HISTORY_FILES: Record<string, string> = {
  [`${ARCHIVE}/bread/plan.json`]: '{"contract":1,"name":"bread","source":null,"created":"2026-11-01T10:00Z"}',
  [`${ARCHIVE}/bread/SUMMARY.md`]: SUMMARY,
  [`${ARCHIVE}/jam/plan.json`]: '{"contract":1,"name":"jam","source":null,"created":"2026-10-01T10:00Z"}',
  [`${SOUP}/plan.json`]: '{"contract":1,"name":"soup","source":null,"created":"2026-11-02T10:00Z"}',
  [`${SOUP}/phase-0-base/F0-01-boil.md`]:
    'Status: done\nType: code\nTrack: base\nTier: junior\nStarted: 2026-11-02T10:00Z\nFinished: 2026-11-02T11:00Z\n\n# F0-01 - Boil\n',
};

/** Tokens on the task in progress, and the plan's timeline events that cite it. */
const TIMELINE_FILES: Record<string, string> = {
  [`${PLAN}/phase-0-base/F0-02-bake.md`]:
    'Status: in-progress\nType: code\nTrack: base\nTier: mid\nBlocked by: F0-01\nTokens: 120000\nStarted: 2026-11-17T07:35Z\n\n# F0-02 - Bake\n\n## Goal\n\nThe oven at the right heat.\n\n## Done when\n\n- [x] Hot\n- [ ] Baked\n',
  [`${PLAN}/notes/timeline.tsv`]: '2026-11-17T07:35Z\tclaim\tF0-02\ts1\t-\n2026-11-17T08:10Z\trelease\tF0-02\ts1\t-\n',
};

/** The blocker cycle: the plates wait on the meal that waits on them. */
const CYCLE_FILES: Record<string, string> = {
  [`${PLAN}/phase-1-table/F1-01-plates.md`]:
    'Status: ready\nType: code\nTrack: table\nTier: junior\nBlocked by: F1-02\n\n# F1-01 - Plates\n',
};

/** Sizes on the example, for the forecast: the two decisions of the owner stay, and one task has no size. */
const FORECAST_FILES: Record<string, string> = {
  [`${PLAN}/phase-0-base/F0-02-bake.md`]:
    'Status: in-progress\nType: code\nTrack: base\nTier: mid\nSize: medium\nBlocked by: F0-01\nStarted: 2026-11-17T07:35Z\n\n# F0-02 - Bake\n',
  [`${PLAN}/phase-1-table/F1-01-plates.md`]: 'Status: ready\nType: code\nTrack: table\nTier: junior\nSize: small\n\n# F1-01 - Plates\n',
  [`${PLAN}/phase-1-table/F1-03-clean.md`]: 'Status: ready\nType: code\nTrack: table\nTier: mid\nSize: large\n\n# F1-03 - Clean\n',
};

/** The views photographed: the Desktop at its own width and at a narrow one (graphical, with Svg) and the terminal (text only, no Svg). */
const VIEWS: Record<string, View> = {
  desktop: { surface: 'desktop', columns: 98, theme: 'dark' },
  'desktop-narrow': { surface: 'desktop', columns: 60, theme: 'dark' },
  terminal: { surface: 'terminal', columns: 112, theme: 'dark' },
};

const tick = () => new Promise((done) => setTimeout(done, 5));

function nodes(tree: TreeNode): TreeNode[] {
  return [tree, ...tree.children.flatMap((c) => (typeof c === 'string' ? [] : nodes(c)))];
}

/** A session over the example, after its first read; the clock is still, so only the presses read again. */
async function opened(view: View, extra: Record<string, string> = {}): Promise<PreviewSession> {
  const session = new PreviewSession({ fs: memoryFs({ ...files(), ...extra }), root: ROOT, clock: fakeClock(NOW).clock, language: 'en' });
  session.tree(view);
  for (let i = 0; i < 400 && session.version === 0; i++) await tick();
  return session;
}

/** Presses the Button keyed `key` in the tree drawn now, and waits for what the press started to settle. */
async function press(session: PreviewSession, view: View, key: string): Promise<void> {
  session.tree(view);
  if (!session.dispatch({ kind: 'press', key })) {
    const keys = nodes(session.tree(view))
      .map((n) => n.props.key)
      .filter((k) => typeof k === 'string');
    throw new Error(`no Button keyed ${key}; the keys drawn: ${keys.join(', ')}`);
  }
  for (let i = 0, seen = session.version; i < 20; i++, seen = session.version) {
    await tick();
    if (session.version === seen) break;
  }
}

/** Each screen: the presses that reach it from a pane just opened. */
const SCREENS: Record<string, readonly string[]> = {
  now: ['tab-now'],
  'now-waiting-open': ['tab-now', `inbox-line:${PLAN}:F0-04`],
  'plans-closed': ['tab-plans'],
  'plans-open': ['tab-plans', `card:${PLAN}`],
  'plans-forecast': ['tab-plans', `card:${PLAN}`],
  'plans-run-open': ['tab-plans', `card:${PLAN}`, `run-toggle:${PLAN}`],
  'plans-filters': ['tab-plans', 'advanced'],
  'plans-menu': ['tab-plans', `menu:${PLAN}`],
  'task-detail': ['tab-plans', `card:${PLAN}`, `task:${PLAN}:F0-02`],
  'task-detail-two': ['tab-plans', `card:${PLAN}`, `task:${PLAN}:F0-02`, `task:${PLAN}:F0-03`],
  'now-detail': ['tab-now', `now-line:${PLAN}:F0-02`],
  confirmation: ['tab-plans', `card:${PLAN}`, `phase:${PLAN}:phase-1-table`, `task:${PLAN}:F1-01`, `giveup:${PLAN}:F1-01`],
  ideas: ['tab-ideas'],
  'ideas-detail': ['tab-ideas', `idea:${IDEAS}/b-refining.md`],
  'history-empty': ['tab-history'],
  history: ['tab-history'],
  'history-summary': ['tab-history', `history-line:${ARCHIVE}/bread`],
  'history-summary-empty': ['tab-history', `history-line:${ARCHIVE}/jam`],
  'plans-dependencies': ['tab-plans', `card:${PLAN}`, `graph-toggle:${PLAN}`],
  'plans-dependencies-cycle': ['tab-plans', `card:${PLAN}`, `graph-toggle:${PLAN}`],
  'task-detail-timeline': ['tab-plans', `card:${PLAN}`, `task:${PLAN}:F0-02`],
};

/** The files a screen adds over the example plan, by screen. */
const EXTRA: Record<string, Record<string, string>> = {
  history: HISTORY_FILES,
  'history-summary': HISTORY_FILES,
  'history-summary-empty': HISTORY_FILES,
  'plans-dependencies-cycle': CYCLE_FILES,
  'task-detail-timeline': TIMELINE_FILES,
  'plans-forecast': FORECAST_FILES,
};

const VOID = new Set(['input', 'img']);

/** Splits the attributes of a start tag, each `name` or `name="value"`; values never hold a double quote (escaped). */
function attributes(inside: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < inside.length) {
    while (inside[i] === ' ') i++;
    if (i >= inside.length) break;
    const start = i;
    while (i < inside.length && inside[i] !== ' ' && inside[i] !== '=') i++;
    if (inside[i] === '=') {
      const close = inside.indexOf('"', i + 2);
      i = close < 0 ? inside.length : close + 1;
    }
    out.push(inside.slice(start, i));
  }
  return out.sort();
}

/**
 * The fragment one node per line, two spaces per level, attributes in order, the style's declarations one per line and
 * the hover rules one per line: a diff of a pull request reads by element. Text and markup are kept as escaped.
 */
function normalize(html: string): string {
  const lines: string[] = [];
  let depth = 0;
  const line = (text: string) => lines.push(`${'  '.repeat(depth)}${text}`);
  for (let i = 0; i < html.length;) {
    if (html[i] !== '<') {
      const end = html.indexOf('<', i);
      const text = html.slice(i, end < 0 ? html.length : end);
      if (text.trim() !== '') line(JSON.stringify(text));
      i = end < 0 ? html.length : end;
      continue;
    }
    const end = html.indexOf('>', i);
    const tag = html.slice(i + 1, end);
    i = end + 1;
    if (tag.startsWith('/')) {
      depth--;
      continue;
    }
    const space = tag.indexOf(' ');
    const name = space < 0 ? tag : tag.slice(0, space);
    if (name === 'style') {
      const close = html.indexOf('</style>', i);
      line('<style>');
      for (const rule of html.slice(i, close).split('}').filter(Boolean)) line(`  ${rule}}`);
      line('</style>');
      i = close + '</style>'.length;
      continue;
    }
    const attrs = space < 0 ? [] : attributes(tag.slice(space + 1));
    const style = attrs.find((a) => a.startsWith('style="'));
    line(`<${[name, ...attrs.filter((a) => a !== style)].join(' ')}>`);
    if (style) for (const decl of style.slice('style="'.length, -1).split(';')) line(`  ; ${decl}`);
    if (!VOID.has(name)) depth++;
  }
  return `${lines.join('\n')}\n`;
}

const reference = (screen: string, name: string) => `../drawings/${screen}.${name}.html`;

/** The screens of the preview's own, drawn from a fixed tree with no presses: each piece of the pane in its states. */
const FIXED: readonly Screen[] = ['pieces'];

describe('the drawing of each screen', () => {
  for (const screen of FIXED)
    for (const [name, view] of Object.entries(VIEWS))
      it(`${screen} on the ${name}`, async () => {
        const session = new PreviewSession({ fs: memoryFs({}), root: ROOT, clock: fakeClock(NOW).clock, language: 'en' });
        await expect(
          normalize(session.html({ ...view, screen })),
          `The drawing of ${screen} on the ${name} changed. ${UPDATE}`,
        ).toMatchFileSnapshot(reference(screen, name));
      });

  for (const [screen, presses] of Object.entries(SCREENS))
    for (const [name, view] of Object.entries(VIEWS))
      it(`${screen} on the ${name}`, async () => {
        const session = await opened(view, EXTRA[screen]);
        for (const key of presses) await press(session, view, key);
        await expect(normalize(session.html(view)), `The drawing of ${screen} on the ${name} changed. ${UPDATE}`).toMatchFileSnapshot(
          reference(screen, name),
        );
      });

  it('normalizes the same drawing the same way, wherever it runs', async () => {
    const view = VIEWS.desktop as View;
    const first = await opened(view);
    const second = await opened(view);
    expect(normalize(second.html(view))).toBe(normalize(first.html(view)));
  });

  it('puts one node per line, attributes in order, the style and the hover rules split', () => {
    const html =
      '<div class="a" data-key="k" style="gap:1ch;width:50%"><style>.x{a:b}.y{c:d}</style><span>a &amp; b</span><input value="v" class="i"></div>';
    expect(normalize(html)).toBe(
      [
        '<div class="a" data-key="k">',
        '  ; gap:1ch',
        '  ; width:50%',
        '  <style>',
        '    .x{a:b}',
        '    .y{c:d}',
        '  </style>',
        '  <span>',
        '    "a &amp; b"',
        '  <input class="i" value="v">',
        '',
      ].join('\n'),
    );
  });
});

// A screen without its reference fails above; a reference left behind by a screen that no longer exists fails here.
describe('the references', () => {
  it('belong each to a screen and a surface photographed', () => {
    const folder = new URL('../drawings/', import.meta.url);
    const expected = new Set([...Object.keys(SCREENS), ...FIXED].flatMap((s) => Object.keys(VIEWS).map((name) => `${s}.${name}.html`)));
    const kept = existsSync(folder) ? readdirSync(folder) : [];
    expect(
      kept.filter((name) => !expected.has(name)),
      'A reference with no screen: delete it with the screen it photographed.',
    ).toEqual([]);
  });
});
