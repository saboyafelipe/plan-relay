// Give up and Reopen as the person meets them: the buttons in a task's footer, the inline confirmation with what falls or
// what comes back, the reason, and every way it ends: «Go back», a refused reason, a plan that changed, the script's exit
// 0 or its refusal, and a script that could not run.
import { stringsFor } from '@plan-relay/i18n';
import type { ProcessRunInit, ProcessRunResult } from '../mod-api';
import { readPlans, statusMessage } from '../data/load';
import { modFiles } from '../data/files';
import { fakeAgent } from '../testing/agent';
import { settle } from '../testing/clock';
import { PLAN, ROOT } from '../testing/dollar';
import { memoryFs, type MemoryFs } from '../testing/fs';
import { ABANDONED_BLOCK, DONE_BLOCK } from '@plan-relay/panel/model';
import { byKey, byType, fakeElements, isInside, nodeOf, press, terminalElements, textOf, type UiNode } from '../testing/ui';
import { dropConfirmation } from './confirm';
import { clearNotice } from './notice';
import { shell, type ShellActions } from './shell';
import { PaneStates } from './state';
import { phaseTitles, refusalText } from './write-confirm';

const x = stringsFor('en');
const WHEN = new Date(2026, 10, 17, 9, 5);
const TASK_SH = `${PLAN}/task.sh`;

function task(id: string, title: string, header: string): string {
  return `${header}\nType: code\nTrack: base\n\n# ${id} - ${title}\n`;
}

/** F0-01 → F1-01 → F1-02 across two phases, F2-01 done, F2-02 the owner's give-up and F2-03 fallen with it. */
function planFiles(): Record<string, string> {
  return {
    [`${PLAN}/plan.json`]: '{"contract":1,"name":"recipes","source":null,"created":"2026-11-13T15:00Z"}',
    [`${PLAN}/phase-0-base/PHASE.md`]: '# Phase 0 - Base\n',
    [`${PLAN}/phase-0-base/F0-01-setup.md`]: task('F0-01', 'Setup', 'Status: ready'),
    [`${PLAN}/phase-1-more/F1-01-soup.md`]: task('F1-01', 'Soup', 'Status: ready\nBlocked by: F0-01'),
    [`${PLAN}/phase-1-more/F1-02-salad.md`]: task('F1-02', 'Salad', 'Status: draft\nBlocked by: F1-01, F2-01'),
    [`${PLAN}/phase-2-end/F2-01-bread.md`]: task('F2-01', 'Bread', 'Status: in-progress'),
    [`${PLAN}/phase-2-end/F2-02-cake.md`]: task('F2-02', 'Cake', 'Status: abandoned\nGiven up by: owner'),
    [`${PLAN}/phase-2-end/F2-03-pie.md`]: task('F2-03', 'Pie', 'Status: abandoned\nBlocked by: F2-02\nGiven up with: F2-02'),
    [`${PLAN}/phase-2-end/F2-04-jam.md`]: task('F2-04', 'Jam', 'Status: abandoned\nGiven up by: owner'),
    [`${PLAN}/phase-2-end/F2-05-tart.md`]: task('F2-05', 'Tart', 'Status: abandoned\nGiven up by: owner'),
    [`${PLAN}/phase-2-end/F2-06-flan.md`]: task('F2-06', 'Flan', 'Status: abandoned\nBlocked by: F2-05\nGiven up with: F2-05'),
    [`${PLAN}/phase-2-end/F2-07-tea.md`]: task('F2-07', 'Tea', 'Status: abandoned\nBlocked by: F2-06\nGiven up with: F2-05'),
  };
}

async function setUp({
  processed = { exitCode: 0, stdout: '', stderr: '' },
  graphic = true,
}: { processed?: ProcessRunResult | Error; graphic?: boolean } = {}) {
  dropConfirmation();
  clearNotice();
  const fs: MemoryFs = memoryFs(planFiles());
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status(statusMessage(await readPlans(modFiles(fs), ROOT), WHEN, x));
  const processes: { argv: readonly string[]; init: ProcessRunInit | undefined }[] = [];
  const reloads = { count: 0 };
  let answer: ProcessRunResult | Error = processed;
  let broken = false;
  const actions: ShellActions = {
    selectTab: (tab) => panes.selectTab('p', tab),
    refresh: () => undefined,
    act: (transition) => panes.change('p', transition),
    details: panes.details('p'),
    agent: fakeAgent({
      fs: {
        exists: (path) => fs.exists(path),
        read: (path) => (broken ? Promise.reject(new Error('EACCES')) : fs.read(path)),
        list: (path) => fs.list(path),
      },
      exec: async (argv, init) => {
        processes.push({ argv, init });
        if (answer instanceof Error) throw answer;
        return answer;
      },
      reload: () => reloads.count++,
    }),
  };
  const el = graphic ? fakeElements() : terminalElements();
  const draw = () => nodeOf(shell(el, panes.of('p'), x, actions));
  /** Opens the detail of `id` below its line, every phase open; the detail opened before closes. */
  let opened: string | undefined;
  const open = (id: string) => {
    const phases = panes.of('p').last?.plans[0]?.phases.map((f) => f.dir) ?? [];
    panes.change('p', (st) => ({
      ...st,
      tab: 'plans',
      expanded: [PLAN],
      openPhases: { [PLAN]: [...phases, DONE_BLOCK, ABANDONED_BLOCK] },
    }));
    const details = panes.details('p');
    if (opened !== undefined && details.has({ plan: PLAN, id: opened })) details.toggle({ plan: PLAN, id: opened });
    if (!details.has({ plan: PLAN, id })) details.toggle({ plan: PLAN, id });
    opened = id;
  };
  /** Presses the button of `key` and lets the read of the plan settle. */
  const pressed = async (key: string) => {
    press(draw(), key);
    await settle();
    return draw();
  };
  const answerWith = (a: ProcessRunResult | Error) => {
    answer = a;
  };
  const breakReads = () => {
    broken = true;
  };
  return { fs, draw, open, pressed, processes, reloads, answerWith, breakReads };
}

const text = (tree: UiNode, key: string) => textOf(byKey(tree, key) ?? '');
/** The fields of the tree but the Plans tab's search, which stays in view above the detail. */
const fields = (tree: UiNode) => byType(tree, 'Input').filter((i) => i.props.key !== 'search');
const reasonField = (tree: UiNode) => fields(tree)[0] as UiNode;
const type = (tree: UiNode, value: string) => (reasonField(tree).props.onInput as (v: string) => void)(value);

describe('the buttons in a task’s footer', () => {
  it('Give up where the VS Code panel has it; Reopen only on the root of the owner’s give-up', async () => {
    const pane = await setUp();
    const footer = (id: string) => {
      pane.open(id);
      return textOf(byKey(pane.draw(), `task-actions:${PLAN}:${id}`) ?? '');
    };
    expect(footer('F0-01')).toBe('RunCopy commandGive up');
    expect(footer('F1-02')).toBe('Give up');
    expect(footer('F2-01')).toBe('ResumeCopy command');
    expect(footer('F2-02')).toBe('Reopen');
    expect(footer('F2-03')).toBe('');
  });
});

describe('Give up', () => {
  const GIVE_UP = `giveup:${PLAN}:F0-01`;

  it('confirms with the whole cascade across phases, the phases left abandoned, the reason, and «Go back» focused', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    const tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    expect(text(tree, 'confirm-text')).toBe('Giving up F0-01 abandons 3 tasks');
    expect(text(tree, 'confirm-detail')).toBe('To undo it, use “Reopen” on F0-01.');
    expect(text(tree, 'abandoned-phase:phase-0-base')).toBe('Phase “Phase 0 - Base” is abandoned as a whole.');
    expect(text(tree, 'abandoned-phase:phase-1-more')).toBe('Phase “phase-1-more” is abandoned as a whole.');
    expect(byKey(tree, 'abandoned-phase:phase-2-end')).toBeUndefined();
    expect(text(tree, 'fall:F0-01')).toBe('○ F0-01 — Setup · Phase 0 - Base');
    expect(byKey(tree, 'fall:F1-01')?.props.paddingLeft).toBe(2);
    expect(text(tree, 'fall:F1-02')).toBe('◌ F1-02 — Salad · phase-1-more · draft · also depends on F2-01');
    expect(byKey(tree, 'fall:F1-02')?.props.paddingLeft).toBe(4);
    // A graphical surface: the question as a line of its own above the field, no label beside it, no raw «## Log».
    expect(text(tree, 'giveup-question:F0-01')).toBe('Why give up? The reason goes to the task log of F0-01.');
    expect(reasonField(tree).props.label).toBeUndefined();
    expect(reasonField(tree).props.placeholder).toBe('Reason (required)');
    // The reason's field takes the focus, not «Go back».
    expect(reasonField(tree).props.autoFocus).toBe(true);
    expect(byKey(tree, `confirm-back:${GIVE_UP}`)?.props.autoFocus).toBeUndefined();
    expect(byKey(tree, `confirm-ok:${GIVE_UP}`)?.props.label).toBe('Abandon 3 tasks');
  });

  it('on the terminal, the question stays the label of the field, as before', async () => {
    const pane = await setUp({ graphic: false });
    pane.open('F0-01');
    const tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    expect(byKey(tree, 'giveup-question:F0-01')).toBeUndefined();
    expect(reasonField(tree).props.label).toBe('Why give up? The reason goes to the ## Log of F0-01.');
    expect(reasonField(tree).props.placeholder).toBeUndefined();
  });

  it('opens inside the task’s detail, in place of its buttons, with the error border; the rest of the body stays', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    const tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    expect(isInside(tree, `confirm:${GIVE_UP}`, `detail:${PLAN}:F0-01`)).toBe(true);
    expect(byKey(tree, `task-actions:${PLAN}:F0-01`)).toBeUndefined();
    expect(byKey(tree, `detail-summary:${PLAN}:F0-01`)).toBeDefined();
    expect(byKey(tree, `task:${PLAN}:F0-01`)).toBeDefined();
    expect(byKey(tree, 'tabs')).toBeDefined();
    expect(byKey(tree, 'tab-plans')).toBeDefined();
    expect(byKey(tree, `confirm:${GIVE_UP}`)?.props.borderColor).toBe('error');
  });

  it('«Go back» writes nothing and hands the focus back to Give up', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    await pane.pressed(`giveup:${PLAN}:F0-01`);
    const tree = await pane.pressed(`confirm-back:${GIVE_UP}`);
    expect(byKey(tree, `confirm:${GIVE_UP}`)).toBeUndefined();
    expect(byKey(tree, `giveup:${PLAN}:F0-01`)?.props.autoFocus).toBe(true);
    expect(pane.processes).toEqual([]);
  });

  it('an invalid reason leaves «Confirm» dim, and pressing it says why and runs nothing', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    expect(byKey(tree, `confirm-ok:${GIVE_UP}`)?.props.dimColor).toBe(true);
    type(tree, '- aaa');
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(text(tree, 'confirm-error')).toBe('The reason is not valid.');
    expect(pane.processes).toEqual([]);
    type(tree, 'no longer needed');
    tree = pane.draw();
    expect(byKey(tree, 'confirm-error')).toBeUndefined();
    expect(byKey(tree, `confirm-ok:${GIVE_UP}`)?.props.dimColor).toBeUndefined();
    expect(reasonField(tree).props.value).toBe('no longer needed');
    // Enter in the field does not apply.
    (reasonField(tree).props.onSubmit as (v: string) => void)('no longer needed');
    await settle();
    expect(pane.processes).toEqual([]);
  });

  it('exit 0: runs the plan’s task.sh once with the exact argv, closes the block, says what fell and reads again', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'the "soup" moved; see $HOME');
    tree = pane.draw();
    press(tree, `confirm-ok:${GIVE_UP}`);
    // A second press while the first runs does nothing.
    press(tree, `confirm-ok:${GIVE_UP}`);
    press(pane.draw(), `confirm-ok:${GIVE_UP}`);
    await settle();
    expect(pane.processes).toEqual([
      {
        argv: ['sh', TASK_SH, 'giveup', 'F0-01', '--reason', 'the "soup" moved; see $HOME', '--yes'],
        init: { cwd: ROOT, timeoutMs: 20_000 },
      },
    ]);
    tree = pane.draw();
    expect(byKey(tree, `confirm:${GIVE_UP}`)).toBeUndefined();
    expect(text(tree, 'notice')).toBe('F0-01 abandoned, with 2 more tasks');
    expect(pane.reloads.count).toBe(1);
  });

  it('a plan that changed since the confirmation opened refuses without running', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    pane.fs.write(`${PLAN}/phase-1-more/F1-03-tea.md`, task('F1-03', 'Tea', 'Status: ready\nBlocked by: F1-01'));
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(text(tree, 'confirm-error')).toBe(
      'The plan changed while the confirmation was open, and nothing was written. What falls is no longer the same: give up again to see the new graph.',
    );
    expect(pane.processes).toEqual([]);
  });

  it('a task of the cascade that started since refuses with the reader’s words, without running', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    pane.fs.write(`${PLAN}/phase-1-more/F1-01-soup.md`, task('F1-01', 'Soup', 'Status: in-progress\nBlocked by: F0-01'));
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(text(tree, 'confirm-error')).toContain('F1-01 (in-progress)');
    expect(pane.processes).toEqual([]);
  });

  it('the script’s refusal shows its stderr in the block, and nothing else changes; a later press runs again', async () => {
    const pane = await setUp({ processed: { exitCode: 1, stdout: '', stderr: 'Another session holds the lock.\n' } });
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(text(tree, 'confirm-error')).toBe('Another session holds the lock.');
    expect(byKey(tree, 'notice')).toBeUndefined();
    expect(pane.reloads.count).toBe(0);
    pane.answerWith({ exitCode: 0, stdout: '', stderr: '' });
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(pane.processes).toHaveLength(2);
    expect(byKey(tree, `confirm:${GIVE_UP}`)).toBeUndefined();
  });

  it('a script that could not run says so, and that the agent can do it', async () => {
    const pane = await setUp({ processed: new Error('spawn sh ENOENT') });
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(text(tree, 'confirm-error')).toBe(
      'The plan script did not run (spawn sh ENOENT), and nothing changed. You can ask the agent to do it.',
    );
  });

  it('a block left with «Go back» while the script ran shows its end as a notice', async () => {
    const pane = await setUp({ processed: { exitCode: 1, stdout: '', stderr: 'refused' } });
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    tree = pane.draw();
    press(tree, `confirm-ok:${GIVE_UP}`);
    press(pane.draw(), `confirm-back:${GIVE_UP}`);
    await settle();
    expect(text(pane.draw(), 'notice')).toBe('refused');
  });

  it('a reason typed invalid again keeps its refusal shown', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    type(tree, 'a');
    expect(text(pane.draw(), 'confirm-error')).toBe('The reason is not valid.');
  });

  it('a plan that cannot be read on «Confirm» says so in the block, without running', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    let tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    pane.breakReads();
    tree = await pane.pressed(`confirm-ok:${GIVE_UP}`);
    expect(text(tree, 'confirm-error')).toBe('Could not write (EACCES); no task changed.');
    expect(pane.processes).toEqual([]);
  });

  it('a block left with «Go back» while a write that worked ran still says so and reads again', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    const tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    type(tree, 'no longer needed');
    press(pane.draw(), `confirm-ok:${GIVE_UP}`);
    press(pane.draw(), `confirm-back:${GIVE_UP}`);
    await settle();
    expect(text(pane.draw(), 'notice')).toBe('F0-01 abandoned, with 2 more tasks');
    expect(pane.reloads.count).toBe(1);
  });

  it('a task the reader refuses on the press opens nothing and says why', async () => {
    const pane = await setUp();
    pane.open('F1-01');
    pane.fs.write(`${PLAN}/phase-1-more/F1-02-salad.md`, task('F1-02', 'Salad', 'Status: done\nBlocked by: F1-01'));
    const tree = await pane.pressed(`giveup:${PLAN}:F1-01`);
    expect(byKey(tree, `confirm:giveup:${PLAN}:F1-01`)).toBeUndefined();
    expect(text(tree, 'notice')).toContain('F1-02 (done)');
  });

  it('a plan folder gone on the press says so', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    for (const path of Object.keys(planFiles())) pane.fs.remove(path);
    const tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    expect(text(tree, 'notice')).toMatch(/^Could not write \(/);
  });

  it('a plan that rejects the read on the press says so', async () => {
    const pane = await setUp();
    pane.open('F0-01');
    pane.breakReads();
    const tree = await pane.pressed(`giveup:${PLAN}:F0-01`);
    expect(text(tree, 'notice')).toBe('Could not write (EACCES); no task changed.');
  });
});

describe('Reopen', () => {
  const REOPEN = `reopen:${PLAN}:F2-02`;

  it('confirms with what comes back, without a reason, and runs reopen with the exact argv', async () => {
    const pane = await setUp();
    pane.open('F2-02');
    let tree = await pane.pressed(`reopen:${PLAN}:F2-02`);
    expect(text(tree, 'confirm-text')).toBe('Reopen F2-02 and 1 more task?');
    expect(text(tree, 'confirm-detail')).toBe('Back to ready or draft:');
    expect(text(tree, 'back-row:F2-02')).toBe('F2-02 — Cake');
    expect(text(tree, 'back-row:F2-03')).toBe('F2-03 — Pie');
    expect(fields(tree)).toEqual([]);
    expect(byKey(tree, `confirm-ok:${REOPEN}`)?.props.label).toBe('Reopen 2 tasks');
    tree = await pane.pressed(`confirm-ok:${REOPEN}`);
    expect(pane.processes.map((p) => p.argv)).toEqual([['sh', TASK_SH, 'reopen', 'F2-02']]);
    expect(text(tree, 'notice')).toBe('F2-02 reopened, with 1 more task');
  });

  it('what comes back changed since it opened: refuses without running', async () => {
    const pane = await setUp();
    pane.open('F2-02');
    await pane.pressed(`reopen:${PLAN}:F2-02`);
    pane.fs.write(`${PLAN}/phase-2-end/F2-03-pie.md`, task('F2-03', 'Pie', 'Status: ready\nBlocked by: F2-02'));
    const tree = await pane.pressed(`confirm-ok:${REOPEN}`);
    expect(text(tree, 'confirm-error')).toContain('What falls is no longer the same');
    expect(pane.processes).toEqual([]);
  });

  it('a root no longer abandoned refuses with the reader’s words', async () => {
    const pane = await setUp();
    pane.open('F2-02');
    await pane.pressed(`reopen:${PLAN}:F2-02`);
    pane.fs.write(`${PLAN}/phase-2-end/F2-02-cake.md`, task('F2-02', 'Cake', 'Status: ready'));
    const tree = await pane.pressed(`confirm-ok:${REOPEN}`);
    expect(text(tree, 'confirm-error')).toContain('F2-02');
    expect(pane.processes).toEqual([]);
  });
});

describe('Reopen, the other counts and the press', () => {
  it('a root alone: its own title, button and notice', async () => {
    const pane = await setUp();
    pane.open('F2-04');
    let tree = await pane.pressed(`reopen:${PLAN}:F2-04`);
    expect(text(tree, 'confirm-text')).toBe('Reopen F2-04?');
    expect(byKey(tree, `confirm-ok:reopen:${PLAN}:F2-04`)?.props.label).toBe('Reopen the task');
    tree = await pane.pressed(`confirm-ok:reopen:${PLAN}:F2-04`);
    expect(text(tree, 'notice')).toBe('F2-04 reopened');
  });

  it('a root with two more: counted', async () => {
    const pane = await setUp();
    pane.open('F2-05');
    let tree = await pane.pressed(`reopen:${PLAN}:F2-05`);
    expect(text(tree, 'confirm-text')).toBe('Reopen F2-05 and 2 more tasks?');
    tree = await pane.pressed(`confirm-ok:reopen:${PLAN}:F2-05`);
    expect(text(tree, 'notice')).toBe('F2-05 reopened, with 2 more tasks');
  });

  it('a root the reader refuses on the press, or a plan that cannot be read, opens nothing', async () => {
    const pane = await setUp();
    pane.open('F2-02');
    pane.fs.write(`${PLAN}/phase-2-end/F2-02-cake.md`, task('F2-02', 'Cake', 'Status: ready'));
    let tree = await pane.pressed(`reopen:${PLAN}:F2-02`);
    expect(byKey(tree, `confirm:reopen:${PLAN}:F2-02`)).toBeUndefined();
    expect(text(tree, 'notice')).toContain('F2-02');
    pane.open('F2-04');
    pane.breakReads();
    tree = await pane.pressed(`reopen:${PLAN}:F2-04`);
    expect(text(tree, 'notice')).toBe('Could not write (EACCES); no task changed.');
  });

  it('a give-up of one task: its own title and button', async () => {
    const pane = await setUp();
    pane.open('F1-02');
    const tree = await pane.pressed(`giveup:${PLAN}:F1-02`);
    expect(byKey(tree, `confirm-ok:giveup:${PLAN}:F1-02`)?.props.label).toBe('Abandon the task');
    type(tree, 'no longer needed');
    expect(text(await pane.pressed(`confirm-ok:giveup:${PLAN}:F1-02`), 'notice')).toBe('F1-02 abandoned');
  });

  it('a give-up of two: with 1 more task', async () => {
    const pane = await setUp();
    pane.open('F1-01');
    const tree = await pane.pressed(`giveup:${PLAN}:F1-01`);
    type(tree, 'no longer needed');
    expect(text(await pane.pressed(`confirm-ok:giveup:${PLAN}:F1-01`), 'notice')).toBe('F1-01 abandoned, with 1 more task');
  });
});

describe('phaseTitles', () => {
  it('a folder the plan does not list shows itself', () => {
    const title = phaseTitles({ phases: [{ dir: 'phase-0-base', title: 'Base' }] } as never);
    expect(title('phase-0-base')).toBe('Base');
    expect(title('phase-9-gone')).toBe('phase-9-gone');
  });
});

describe('refusalText', () => {
  it('names the plan folder for a task that is not there', () => {
    expect(refusalText({ key: 'task.notFound', args: ['F9-09'] }, PLAN, x)).toContain(PLAN);
    expect(refusalText({ key: 'task.invalidReason', args: [] }, PLAN, x)).toBe('The reason is not valid.');
  });
});
