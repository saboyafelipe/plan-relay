// Run by `claude plugin test` through tools/mod-test.sh, never by vitest: `claude-code/testing` only exists inside the
// Claude Code binary. The kit mounts the pane the plugin's bundle draws under each surface's rules; it never paints.
import { test, expect, mock } from 'claude-code/testing';

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const;

const ROOT = '/home/dev/project';
const PLAN = `${ROOT}/agent_plans/recipes`;
const OTHER = `${ROOT}/agent_plans/garden`;
const IDEAS = `${ROOT}/agent_plans/_ideas`;
const IDEA = `${IDEAS}/soup.md`;

// A small plan, as `$.fs` would find it: plan.json and one task.
const FILES: Record<string, string> = {
  [`${PLAN}/plan.json`]: '{"contract":1,"name":"recipes","source":null,"created":"2026-11-13T15:00Z"}',
  [`${PLAN}/phase-0-base/F0-01-setup.md`]: 'Status: ready\nType: code\nTrack: base\n\n# F0-01 - Setup\n',
  [`${PLAN}/phase-0-base/F0-02-oven.md`]:
    'Status: ready\nType: decision\nTrack: base\n\n# F0-02 - Pick the oven\n\n## Options\n\n- **Gas** (recommended): fast.\n- **Electric**: even.\n',
  [`${PLAN}/phase-0-base/F0-03-taste.md`]:
    'Status: ready\nType: human\nTrack: base\n\n# F0-03 - Taste the soup\n\n## Steps\n\n1. Taste it **hot**.\n\n## Done when\n\n- [ ] Tasted\n',
  [`${PLAN}/notes/run-2026-12-03.md`]:
    '# Autopilot - agent_plans/recipes - 2026-12-03\n\n## Preflight\n- Parallelism: 1 - Decisions: decide\n\n## Tasks\n### 09:10 F0-01 - COMPLETED\n- Tier: mid (flash)\n- Done: Set it up.\n- Decisions [autopilot]: Keep it small - fewer moving parts\n- Commits: -\n- Escalation: -\n\n## Closing\n- Progress: 0 of 2 (0 %) -> 1 of 2 (50 %)\n',
  [`${OTHER}/plan.json`]: '{"contract":1,"name":"garden","source":null,"created":"2026-11-13T15:00Z"}',
  [`${OTHER}/phase-0-base/F0-01-dig.md`]: 'Status: ready\nType: code\nTrack: base\n\n# F0-01 - Dig\n',
  [IDEA]: 'Status: refining\nOpen questions: 1\n\n# Soup of the day\n',
};

const DIRS: Record<string, string[]> = {
  [`${ROOT}/agent_plans`]: ['recipes', 'garden'],
  [PLAN]: ['phase-0-base', 'notes'],
  [OTHER]: ['phase-0-base'],
  [IDEAS]: [],
  [`${PLAN}/notes`]: [],
  [`${PLAN}/phase-0-base`]: [],
  [`${OTHER}/phase-0-base`]: [],
};

function entries(path: string) {
  const dirs = (DIRS[path] ?? []).map((name) => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }));
  const files = Object.keys(FILES)
    .filter((f) => f.startsWith(`${path}/`) && !f.slice(path.length + 1).includes('/'))
    .map((f) => ({ name: f.slice(path.length + 1), kind: 'file', size: 1, mtimeMs: 1, isLink: false }));
  return [...dirs, ...files];
}

function missing(path: string): Error {
  return Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), { code: 'ENOENT' });
}

/** The card's secondary actions are behind its «⋯»: opens it, unless an earlier mount left it open. */
async function openMenu(ui: {
  find: (q: { type: string; text: RegExp }) => Promise<unknown>;
  press: (q: { key: string }) => Promise<unknown>;
}): Promise<void> {
  if ((await ui.find({ type: 'Button', text: /^Delete plan…$/ })) === undefined) await ui.press({ key: `menu:${PLAN}` });
}

// A stub of the host API answers with `{ value }`; a bare value makes the engine skip the stub.
// `processes` keeps the argv of each `$.process.run`; the script it would run is not there, so every run exits 0, with
// the line the trash verb prints (the other verbs' stdout is not read).
function stubHost(on: Parameters<Parameters<typeof test>[1]>[1], processes: unknown[] = []): void {
  mock.clock(on);
  mock.store(on);
  on('session.root', async () => ({ value: ROOT }));
  on('fs.exists', async (_$, e: { path: string }) => ({ value: e.path in FILES || e.path in DIRS }));
  on('fs.read', async (_$, e: { path: string }) => {
    const text = FILES[e.path];
    if (text === undefined) throw missing(e.path);
    return { value: text };
  });
  on('fs.list', async (_$, e: { path: string }) => {
    if (!(e.path in DIRS)) throw missing(e.path);
    return { value: entries(e.path) };
  });
  on('process.run', async (_$, e: { argv?: unknown }) => {
    processes.push(e.argv);
    return { value: { exitCode: 0, stdout: 'agent_plans/_trash/recipes-20261117T130200Z\n', stderr: '' } };
  });
  on('ui.log', async () => ({ value: undefined }));
}

test('the pane reads a small plan, shows its card and opens its tree on every surface', async ($, on) => {
  stubHost(on);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    expect(await ui.find({ type: 'Button', text: /Plans/ })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /recipes/ })).toBeDefined();
    await ui.press({ key: `card:${PLAN}` });
    expect(await ui.find({ type: 'Button', text: /F0-01 Setup/ })).toBeDefined();
    // The open cards are saved: closing it again leaves the next surface as this one started.
    await ui.press({ key: `card:${PLAN}` });
    await ui.unmount();
  }
});

test('the Ideas tab draws its cards and opens an idea below its line, with Refine in it, on every surface', async ($, on) => {
  stubHost(on);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: 'tab-ideas' });
    expect(await ui.find({ type: 'Button', text: /^New idea$/ })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /Soup of the day/ })).toBeDefined();
    await ui.press({ key: `idea:${IDEA}` });
    expect(await ui.find({ type: 'Button', text: /^Refine$/ })).toBeDefined();
    // The line closes its own detail.
    await ui.press({ key: `idea:${IDEA}` });
    expect(await ui.find({ type: 'Button', text: /^Refine$/ })).toBeUndefined();
    await ui.press({ key: 'tab-plans' });
    await ui.unmount();
  }
});

test('Filters opens the filter panel under the toolbar, with its chips, and Done closes it, on every surface', async ($, on) => {
  stubHost(on);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: 'advanced' });
    expect(await ui.find({ type: 'Button', text: /^Clear filters$/ })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /^Done$/ })).toBeDefined();
    // The open panel is saved: closing it leaves the next surface as this one started.
    await ui.press({ key: 'filters-done' });
    expect(await ui.find({ type: 'Button', text: /^Clear filters$/ })).toBeUndefined();
    await ui.unmount();
  }
});

test('Run in a task detail runs the plan skill by name on every surface', async ($, on) => {
  stubHost(on);
  const sent: { command: string; args: string; origin?: string }[] = [];
  // `command.run` is an event: the hook sees the command apart from its arguments, and the plugin as its origin, and
  // answers in place of the skill.
  on('command.run', async (_$, e: { command: string; args: string; origin?: { kind?: string } }) => {
    sent.push({ command: e.command, args: e.args, origin: e.origin?.kind });
    return { text: '' };
  });
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: `card:${PLAN}` });
    await ui.press({ key: `task:${PLAN}:F0-01` });
    expect(await ui.find({ type: 'Button', text: /^Run$/ })).toBeDefined();
    await ui.press({ key: `run:${PLAN}:F0-01` });
    // The click does not wait for the command; let it reach the hook.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.at(-1)).toEqual({ command: 'plan-relay:plan', args: 'recipes F0-01', origin: 'plugin' });
    // The row of buttons is the state of the action until dismissed.
    expect(await ui.find({ type: 'Text', text: /Sent/ })).toBeDefined();
    await ui.press({ key: 'action-state-dismiss' });
    // The line closes its own detail.
    await ui.press({ key: `task:${PLAN}:F0-01` });
    await ui.press({ key: `card:${PLAN}` });
    await ui.unmount();
  }
  expect(sent.length).toBe(SURFACES.length);
});

test('View graph on an open card asks the agent by prompt on the Desktop, and exists on no other surface', async ($, on) => {
  stubHost(on);
  const hasRunLog = Object.keys(FILES).some((f) => f.startsWith(`${PLAN}/notes/run-`));
  const asked: string[] = [];
  // `prompt.submit` is an event: the hook sees the prompt the plugin submits, and drops it here in place of a turn.
  on('prompt.submit', async (_$, e: { text: string }) => {
    asked.push(e.text);
    return { drop: 'kit: no turn' };
  });
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: `card:${PLAN}` });
    expect(await ui.find({ type: 'Button', text: /^Run plan$/ })).toBeDefined();
    await openMenu(ui);
    const graph = await ui.find({ type: 'Button', text: /^View graph$/ });
    if (surface === 'desktop') {
      expect(graph).toBeDefined();
      await ui.press({ key: `screen-graph:${PLAN}` });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(asked.at(-1)).toBe('Show the dependency graph of the plan "recipes" with the show_plan_graph tool.');
      expect(await ui.find({ type: 'Text', text: /Dropped: kit: no turn/ })).toBeDefined();
      await ui.press({ key: 'action-state-dismiss' });
    } else {
      expect(graph).toBeUndefined();
    }
    // View run summary only on the Desktop, and only for a plan with a run log (notes/run-*.md).
    const summary = await ui.find({ type: 'Button', text: /^View run summary$/ });
    if (surface === 'desktop' && hasRunLog) expect(summary).toBeDefined();
    else expect(summary).toBeUndefined();
    await ui.press({ key: `card:${PLAN}` });
    await ui.unmount();
  }
  expect(asked.length).toBe(1);
});

test('Full steps on a human task card asks the agent for its screen on the Desktop, and exists on no other surface', async ($, on) => {
  stubHost(on);
  const asked: string[] = [];
  on('prompt.submit', async (_$, e: { text: string }) => {
    asked.push(e.text);
    return { drop: 'kit: no turn' };
  });
  const card = `${PLAN}:F0-03`;
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: 'tab-now' });
    await ui.press({ key: `inbox-line:${card}` });
    expect(await ui.find({ type: 'Button', text: /^Mark as done…$/ })).toBeDefined();
    const steps = await ui.find({ type: 'Button', text: /^Full steps ›$/ });
    if (surface === 'desktop') {
      expect(steps).toBeDefined();
      await ui.press({ key: `inbox-full-steps:${card}` });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(asked.at(-1)).toBe('Show the full steps of the task F0-03 of the plan "recipes" with the show_human_task tool.');
      expect(await ui.find({ type: 'Text', text: /Dropped: kit: no turn/ })).toBeDefined();
      await ui.press({ key: 'action-state-dismiss' });
    } else {
      expect(steps).toBeUndefined();
    }
    await ui.press({ key: `inbox-line:${card}` });
    await ui.press({ key: 'tab-plans' });
    await ui.unmount();
  }
  expect(asked.length).toBe(1);
});

test('the Now tab draws its «Unblock next» section, with no group chips, on every surface', async ($, on) => {
  stubHost(on);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: 'tab-now' });
    expect(await ui.find({ type: 'Button', text: /Unblock next/ })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /^free \(/ })).toBeUndefined();
    await ui.unmount();
  }
});

test('the Now tab opens with the decision waiting on the owner, its card open with its options, on every surface', async ($, on) => {
  stubHost(on);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    expect(await ui.find({ type: 'Text', text: /◆ 2/ })).toBeDefined();
    await ui.press({ key: 'tab-now' });
    expect(await ui.find({ type: 'Text', text: /^Waiting on you$/ })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /^Pick the oven$/ })).toBeDefined();
    // The options are Markdown, and the answer line (Select, reason, Answer…) sits in the card.
    expect(await ui.find({ type: 'Markdown', text: /Gas\*\* \(recommended\)/ })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /^Answer…$/ })).toBeDefined();
    // The tab is saved: going back to Plans leaves the next surface as this one started.
    await ui.press({ key: 'tab-plans' });
    await ui.unmount();
  }
});

test('Answer on an Inbox decision confirms inline, then runs the plan skill with the answer on every surface', async ($, on) => {
  stubHost(on);
  const sent: { command: string; args: string }[] = [];
  on('command.run', async (_$, e: { command: string; args: string }) => {
    sent.push({ command: e.command, args: e.args });
    return { text: '' };
  });
  const card = `${PLAN}:F0-02`;
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: 'tab-now' });
    expect(await ui.find({ type: 'Select' })).toBeDefined();
    // Quotes and a line break travel as typed into the field; the command gets them on one line.
    await ui.input({ key: `inbox-reason:${card}`, text: 'it is "fast"\nand cheap', kind: 'change' });
    await ui.press({ key: `inbox-answer:${card}` });
    expect(await ui.find({ type: 'Text', text: /answer: Gas — reason: it is "fast" and cheap/ })).toBeDefined();
    expect(sent.length).toBe(SURFACES.indexOf(surface));
    await ui.press({ key: `confirm-ok:inbox-answer:${card}` });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.at(-1)).toEqual({ command: 'plan-relay:plan', args: 'recipes F0-02 answer: Gas — reason: it is "fast" and cheap' });
    await ui.press({ key: 'tab-plans' });
    await ui.unmount();
  }
  expect(sent.length).toBe(SURFACES.length);
});

test('an open plan card shows the review of its last run, read only, on every surface', async ($, on) => {
  stubHost(on);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: `card:${PLAN}` });
    expect(await ui.find({ text: /Last run/ })).toBeDefined();
    await ui.press({ key: `run-toggle:${PLAN}` });
    expect(await ui.find({ text: /1 task\(s\) run/ })).toBeDefined();
    expect(await ui.find({ text: /Autopilot decisions \(1\)/ })).toBeDefined();
    // The section stays open in the pane's state between mounts: close it for the next surface.
    await ui.press({ key: `run-toggle:${PLAN}` });
    await ui.press({ key: `card:${PLAN}` });
    await ui.unmount();
  }
});

test('Give up in a task detail confirms inline with the reason, then runs the plan script on every surface', async ($, on) => {
  const processes: unknown[] = [];
  stubHost(on, processes);
  const confirm = `confirm-ok:giveup:${PLAN}:F0-01`;
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: `card:${PLAN}` });
    await ui.press({ key: `task:${PLAN}:F0-01` });
    await ui.press({ key: `giveup:${PLAN}:F0-01` });
    expect(await ui.find({ type: 'Button', text: /Abandon the task/ })).toBeDefined();
    await ui.input({ key: 'giveup-reason:F0-01', text: 'not needed', kind: 'change' });
    await ui.press({ key: confirm });
    // The press does not wait for the script; let the plan's read and the run settle.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await ui.find({ type: 'Text', text: /F0-01 abandoned/ })).toBeDefined();
    // The line closes its own detail, so the next surface opens it again.
    await ui.press({ key: `task:${PLAN}:F0-01` });
    await ui.press({ key: `card:${PLAN}` });
    await ui.unmount();
  }
  // The argv's shape is checked in vitest; here, one run per surface.
  expect(processes.length).toBe(SURFACES.length);
});

test('Delete plan on the open card confirms inline with the warning, then runs the plan script on every surface', async ($, on) => {
  const processes: unknown[] = [];
  stubHost(on, processes);
  const confirm = `confirm-ok:delete:${PLAN}`;
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    await ui.find({ type: 'Button', text: /recipes/ });
    await ui.press({ key: `card:${PLAN}` });
    await openMenu(ui);
    await ui.press({ key: `delete-plan:${PLAN}` });
    expect(await ui.find({ type: 'Text', text: /agent_plans\/_trash\// })).toBeDefined();
    await ui.press({ key: confirm });
    // The press does not wait for the script; let the plan's read and the run settle.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await ui.find({ type: 'Text', text: /was moved to agent_plans\/_trash\/recipes-/ })).toBeDefined();
    // The stub moves nothing: the card is still there to close for the next surface.
    await ui.press({ key: `card:${PLAN}` });
    await ui.unmount();
  }
  expect(processes.length).toBe(SURFACES.length);
});
