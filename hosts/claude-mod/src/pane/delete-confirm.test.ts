// Delete plan and Delete and map again as the person meets them: the button on the open card, Create tasks of an idea
// that already produced a plan, the VS Code warning (strong with work running or a state not read), and every way it
// ends: «Go back», a state that changed, the script's exit 0, its refusal (with the line for old scripts), and a script
// that could not run. The map command goes only after exit 0.
import { stringsFor } from '@plan-relay/i18n';
import type { CommandRunArgs, ProcessRunInit, ProcessRunResult } from '../mod-api';
import { readPlans, statusMessage } from '../data/load';
import { modFiles } from '../data/files';
import { fakeAgent } from '../testing/agent';
import { settle } from '../testing/clock';
import { PLAN, ROOT } from '../testing/dollar';
import { memoryFs } from '../testing/fs';
import { byKey, fakeElements, isInside, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { dropConfirmation } from './confirm';
import { TRASH_SCRIPTS_VERSION } from './delete-confirm';
import { clearNotice } from './notice';
import { shell, type ShellActions } from './shell';
import { PaneStates } from './state';

const x = stringsFor('en');
const WHEN = new Date(2026, 10, 17, 9, 5);
const IDEA = `${ROOT}/agent_plans/_ideas/soup.md`;
const IDEA_PATH = 'agent_plans/_ideas/soup.md';
const TRASHED = 'agent_plans/_trash/recipes-20261117T130200Z';
const DELETE = `delete:${PLAN}`;
const DELETE_AND_MAP = `delete-and-map:${IDEA}`;

interface Plan {
  /** F0-02 is in progress. */
  running?: boolean;
  /** An autopilot log with no closing. */
  runOpen?: boolean;
  /** The plan.json `source`. */
  source?: string | null;
  /** The stamp of task.sh; `null` drops the line. */
  stamp?: number | null;
  /** plan.json is not JSON. */
  broken?: boolean;
  questions?: number;
}

function files(o: Plan): Record<string, string> {
  const source = o.source === undefined ? null : o.source;
  const stamp = o.stamp === undefined ? TRASH_SCRIPTS_VERSION : o.stamp;
  return {
    [`${PLAN}/plan.json`]: o.broken ? '{' : JSON.stringify({ contract: 1, name: 'recipes', source, created: '2026-11-13T15:00Z' }),
    [`${PLAN}/task.sh`]: stamp === null ? '#!/bin/sh\n' : `#!/bin/sh\n# scripts_version: ${stamp}\n`,
    [`${PLAN}/phase-0-base/PHASE.md`]: '# Phase 0 - Base\n',
    [`${PLAN}/phase-0-base/F0-01-setup.md`]: 'Status: ready\nType: code\n\n# F0-01 - Setup\n',
    [`${PLAN}/phase-0-base/F0-02-soup.md`]: `Status: ${o.running ? 'in-progress' : 'ready'}\nType: code\n\n# F0-02 - Soup\n`,
    ...(o.runOpen ? { [`${PLAN}/notes/run-2026-11-17.md`]: '# Run\n' } : {}),
    [IDEA]: `Status: ready\nOpen questions: ${o.questions ?? 0}\n\n# Soup\n`,
  };
}

async function setUp(o: Plan = {}) {
  dropConfirmation();
  clearNotice();
  const fs = memoryFs(files(o));
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status(statusMessage(await readPlans(modFiles(fs), ROOT), WHEN, x));
  const processes: { argv: readonly string[]; init: ProcessRunInit | undefined }[] = [];
  const commands: CommandRunArgs[] = [];
  const reloads = { count: 0 };
  let answer: ProcessRunResult | Error = { exitCode: 0, stdout: `${TRASHED}\n`, stderr: '' };
  const actions: ShellActions = {
    selectTab: (tab) => panes.selectTab('p', tab),
    refresh: () => undefined,
    act: (transition) => panes.change('p', transition),
    ideaDetails: panes.ideaDetails('p'),
    agent: fakeAgent({
      fs,
      run: async (input) => {
        commands.push(input);
        return {};
      },
      exec: async (argv, init) => {
        processes.push({ argv, init });
        if (answer instanceof Error) throw answer;
        return answer;
      },
      reload: () => reloads.count++,
    }),
  };
  const draw = () => nodeOf(shell(fakeElements(), panes.of('p'), x, actions));
  /** Plans, with the card's «⋯» open: Delete plan is a secondary action. */
  const openCard = () => panes.change('p', (st) => ({ ...st, tab: 'plans', expanded: [PLAN], menuOpen: PLAN }));
  const openIdea = () => {
    panes.change('p', (st) => ({ ...st, tab: 'ideas' }));
    if (!panes.ideaDetails('p').has(IDEA)) panes.ideaDetails('p').toggle(IDEA);
  };
  const pressed = async (key: string) => {
    press(draw(), key);
    await settle();
    return draw();
  };
  const answerWith = (a: ProcessRunResult | Error) => {
    answer = a;
  };
  return { fs, panes, draw, openCard, openIdea, pressed, processes, commands, reloads, answerWith };
}

const text = (tree: UiNode, key: string) => textOf(byKey(tree, key) ?? '');
const TRASH_ARGV = ['sh', `${PLAN}/task.sh`, 'trash', '--yes'];

describe('Delete plan, behind the card’s «⋯»', () => {
  it('is the last button of the secondary row, and a plan that could not be read has it alone', async () => {
    const pane = await setUp();
    pane.openCard();
    expect(text(pane.draw(), `plan-actions:${PLAN}`)).toBe('Copy run commandDelete plan…');
    const broken = await setUp({ broken: true });
    broken.openCard();
    expect(text(broken.draw(), `plan-actions:${PLAN}`)).toBe('Delete plan…');
  });

  it('confirms with the warning that says where the plan goes, and «Go back» focused', async () => {
    const pane = await setUp();
    pane.openCard();
    const tree = await pane.pressed(`delete-plan:${PLAN}`);
    expect(text(tree, 'confirm-text')).toBe('Delete the plan "recipes" (agent_plans/recipes/)?');
    expect(text(tree, 'confirm-detail')).toBe(x.t('mod.trash', 'recipes'));
    expect(byKey(tree, `confirm-back:${DELETE}`)?.props.autoFocus).toBe(true);
    expect(byKey(tree, `confirm-ok:${DELETE}`)?.props.label).toBe('Delete');
  });

  it('opens inside the card, in place of its row, with the error border; the card and the tab stay', async () => {
    const pane = await setUp();
    pane.openCard();
    const tree = await pane.pressed(`delete-plan:${PLAN}`);
    expect(isInside(tree, `confirm:${DELETE}`, `plan:${PLAN}`)).toBe(true);
    expect(byKey(tree, `plan-actions:${PLAN}`)).toBeUndefined();
    expect(byKey(tree, `card:${PLAN}`)).toBeDefined();
    expect(byKey(tree, 'tab-title')).toBeDefined();
    expect(byKey(tree, `confirm:${DELETE}`)?.props.borderColor).toBe('error');
  });

  it('the warning is strong with a task in progress, with an open run, and with a state not read', async () => {
    const detail = async (o: Plan, unreadable = false, gone = false) => {
      const pane = await setUp(o);
      if (unreadable) pane.fs.read = () => Promise.reject(new Error('EACCES'));
      // The folder went away since the last read: the reader says so instead of rejecting.
      const list = pane.fs.list;
      if (gone) pane.fs.list = (path) => (path === PLAN ? Promise.reject(new Error(`ENOENT: ${path}`)) : list(path));
      pane.openCard();
      return text(await pane.pressed(`delete-plan:${PLAN}`), 'confirm-detail');
    };
    expect(await detail({ running: true })).toBe(x.t('notice.workRunning', '1 task in progress', x.t('mod.trash', 'recipes')));
    expect(await detail({ runOpen: true })).toBe(x.t('notice.workRunning', 'an open autopilot run', x.t('mod.trash', 'recipes')));
    expect(await detail({}, true)).toBe(x.t('notice.statusUnreadable', x.t('mod.trash', 'recipes')));
    expect(await detail({}, false, true)).toBe(x.t('notice.statusUnreadable', x.t('mod.trash', 'recipes')));
  });

  it('«Go back» runs nothing and hands the focus back to Delete plan', async () => {
    const pane = await setUp();
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    const tree = await pane.pressed(`confirm-back:${DELETE}`);
    expect(byKey(tree, `confirm:${DELETE}`)).toBeUndefined();
    expect(byKey(tree, `delete-plan:${PLAN}`)?.props.autoFocus).toBe(true);
    expect(pane.processes).toEqual([]);
  });

  it('Confirm runs the trash verb once at the root, then closes, says where the plan went and reads again', async () => {
    const pane = await setUp();
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    press(pane.draw(), `confirm-ok:${DELETE}`);
    press(pane.draw(), `confirm-ok:${DELETE}`);
    await settle();
    const tree = pane.draw();
    expect(pane.processes).toEqual([{ argv: TRASH_ARGV, init: { cwd: ROOT, timeoutMs: 20_000 } }]);
    expect(byKey(tree, `confirm:${DELETE}`)).toBeUndefined();
    expect(text(tree, 'notice')).toBe(`The plan "recipes" was moved to ${TRASHED}.`);
    expect(pane.reloads.count).toBe(1);
  });

  it('a plan whose state can still not be read is deleted all the same', async () => {
    const pane = await setUp();
    pane.fs.read = () => Promise.reject(new Error('EACCES'));
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    await pane.pressed(`confirm-ok:${DELETE}`);
    expect(pane.processes.map((p) => p.argv)).toEqual([TRASH_ARGV]);
  });

  it('work that started while the block was open refuses without running', async () => {
    const pane = await setUp();
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    pane.fs.write(`${PLAN}/phase-0-base/F0-02-soup.md`, 'Status: in-progress\nType: code\n\n# F0-02 - Soup\n');
    const tree = await pane.pressed(`confirm-ok:${DELETE}`);
    expect(text(tree, 'confirm-error')).toBe(x.t('giveup.changed', x.t('mod.workChanged')));
    expect(pane.processes).toEqual([]);
  });

  it('a refusal of the script stays in the block, and nothing reads again', async () => {
    const pane = await setUp();
    pane.answerWith({ exitCode: 1, stdout: '', stderr: 'Another session is working on F0-02 right now.\n' });
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    const tree = await pane.pressed(`confirm-ok:${DELETE}`);
    expect(text(tree, 'confirm-error')).toBe('Another session is working on F0-02 right now.');
    expect(pane.reloads.count).toBe(0);
  });

  it('scripts older than the trash verb: their usage, and a line that says what to do instead', async () => {
    for (const stamp of [TRASH_SCRIPTS_VERSION - 1, null]) {
      const pane = await setUp({ stamp });
      pane.answerWith({ exitCode: 1, stdout: '', stderr: 'Unknown action: trash (claim|close|release|cancel|giveup|reopen)\n' });
      pane.openCard();
      await pane.pressed(`delete-plan:${PLAN}`);
      const tree = await pane.pressed(`confirm-ok:${DELETE}`);
      expect(text(tree, 'confirm-error')).toBe(
        `Unknown action: trash (claim|close|release|cancel|giveup|reopen)\n${x.t('mod.trashOldScripts', 'recipes')}`,
      );
    }
  });

  it('a task.sh that cannot be read adds no line', async () => {
    const pane = await setUp();
    pane.answerWith({ exitCode: 1, stdout: '', stderr: 'no' });
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    const read = pane.fs.read;
    pane.fs.read = (path) => (path.endsWith('task.sh') ? Promise.reject(new Error('EACCES')) : read(path));
    expect(text(await pane.pressed(`confirm-ok:${DELETE}`), 'confirm-error')).toBe('no');
  });

  it('a script that could not run says so in the block', async () => {
    const pane = await setUp();
    pane.answerWith(new Error('no surface'));
    pane.openCard();
    await pane.pressed(`delete-plan:${PLAN}`);
    expect(text(await pane.pressed(`confirm-ok:${DELETE}`), 'confirm-error')).toBe(x.t('mod.scriptNotRun', 'no surface'));
  });
});

describe('Create tasks of an idea that already produced a plan', () => {
  it('with no plan from the idea, it maps at once as before', async () => {
    const pane = await setUp();
    pane.openIdea();
    await pane.pressed(`map:${IDEA}`);
    expect(pane.commands).toEqual([{ command: 'plan-relay:map', args: IDEA_PATH }]);
  });

  it('offers to open the plan or delete it and map again, with the warning; «Go back» does neither', async () => {
    const pane = await setUp({ source: IDEA_PATH });
    pane.openIdea();
    let tree = await pane.pressed(`map:${IDEA}`);
    expect(text(tree, 'confirm-text')).toBe('This file already produced the plan "recipes" (agent_plans/recipes/).');
    expect(text(tree, 'confirm-detail')).toBe(x.t('mod.trash', 'recipes'));
    expect(text(tree, 'confirm-buttons')).toBe('Go backOpen the existing oneDelete and map again');
    expect(byKey(tree, 'confirm-questions')).toBeUndefined();
    // In the idea's detail, in place of its footer, with the error border.
    expect(isInside(tree, `confirm:${DELETE_AND_MAP}`, `idea-detail:${IDEA}`)).toBe(true);
    expect(byKey(tree, 'idea-actions')).toBeUndefined();
    expect(byKey(tree, `confirm:${DELETE_AND_MAP}`)?.props.borderColor).toBe('error');
    tree = await pane.pressed(`confirm-back:${DELETE_AND_MAP}`);
    expect(byKey(tree, `map:${IDEA}`)?.props.autoFocus).toBe(true);
    expect(pane.processes).toEqual([]);
    expect(pane.commands).toEqual([]);
  });

  it('a source written with ./ is the same file', async () => {
    const pane = await setUp({ source: `./${IDEA_PATH}` });
    pane.openIdea();
    expect(byKey(await pane.pressed(`map:${IDEA}`), `confirm:${DELETE_AND_MAP}`)).toBeDefined();
  });

  it('open questions are said in the block too', async () => {
    const pane = await setUp({ source: IDEA_PATH, questions: 2 });
    pane.openIdea();
    expect(text(await pane.pressed(`map:${IDEA}`), 'confirm-questions')).toBe('The idea "Soup" has 2 open questions.');
  });

  it('«Open the existing one» goes to Plans with that card open, and nothing runs', async () => {
    const pane = await setUp({ source: IDEA_PATH });
    pane.openIdea();
    await pane.pressed(`map:${IDEA}`);
    const tree = await pane.pressed(`open-existing:${IDEA}`);
    expect(pane.panes.of('p').tab).toBe('plans');
    expect(pane.panes.of('p').expanded).toContain(PLAN);
    expect(byKey(tree, `confirm:${DELETE_AND_MAP}`)).toBeUndefined();
    expect(byKey(tree, `actions-line:${PLAN}`)).toBeDefined();
    expect(pane.processes).toEqual([]);
    expect(pane.commands).toEqual([]);
  });

  it('«Delete and map again» maps once, only after the script exits 0', async () => {
    const pane = await setUp({ source: IDEA_PATH });
    pane.openIdea();
    await pane.pressed(`map:${IDEA}`);
    await pane.pressed(`confirm-ok:${DELETE_AND_MAP}`);
    expect(pane.processes.map((p) => p.argv)).toEqual([TRASH_ARGV]);
    expect(pane.commands).toEqual([{ command: 'plan-relay:map', args: IDEA_PATH }]);
    expect(pane.reloads.count).toBe(1);
  });

  it('no map when the script refuses or cannot run', async () => {
    for (const answer of [{ exitCode: 1, stdout: '', stderr: 'busy' }, new Error('timeout')]) {
      const pane = await setUp({ source: IDEA_PATH });
      pane.answerWith(answer);
      pane.openIdea();
      await pane.pressed(`map:${IDEA}`);
      const tree = await pane.pressed(`confirm-ok:${DELETE_AND_MAP}`);
      expect(byKey(tree, 'confirm-error')).toBeDefined();
      expect(pane.commands).toEqual([]);
    }
  });

  it('no map when the plan changed before Confirm', async () => {
    const pane = await setUp({ source: IDEA_PATH });
    pane.openIdea();
    await pane.pressed(`map:${IDEA}`);
    pane.fs.write(`${PLAN}/notes/run-2026-11-17.md`, '# Run\n');
    await pane.pressed(`confirm-ok:${DELETE_AND_MAP}`);
    expect(pane.processes).toEqual([]);
    expect(pane.commands).toEqual([]);
  });
});
