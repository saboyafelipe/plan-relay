import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stringsFor } from '@plan-relay/i18n';
import { planView } from '@plan-relay/panel/model';
import { discover, discoverIdeas, readPlanTimelineFromFiles, readStatus } from '@plan-relay/reader';
import { nodeFiles } from '@plan-relay/reader/node';
import { copyExample, temporaryFolder } from '@plan-relay/reader/testing';
import { memoryFs } from '../testing/fs';
import { JOURNAL } from '../testing/journal';
import { modFiles } from './files';
import { readPlans, statusMessage } from './load';

/** Every file under `root`, by absolute path: what the in-memory `$.fs` serves. */
function treeOf(root: string): Record<string, string> {
  const tree: Record<string, string> = {};
  for (const name of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!name.isFile()) continue;
    const path = join(name.parentPath, name.name);
    tree[`${root}/${relative(root, path)}`] = readFileSync(path, 'utf8');
  }
  return tree;
}

describe('readPlans', () => {
  let root: string;
  let remove: () => void;

  beforeEach(() => {
    ({ folder: root, remove } = temporaryFolder());
    copyExample(root);
    mkdirSync(join(root, 'agent_plans', '_ideas'));
    writeFileSync(join(root, 'agent_plans', '_ideas', 'dark-mode.md'), 'Status: refining\nOpen: 2\n\n# Dark mode\n');
  });
  afterEach(() => remove());

  it('reads the plans and the ideas over $.fs as the reader does over node:fs', async () => {
    const reading = await readPlans(modFiles(memoryFs(treeOf(root))), root);

    const discovered = await discover(nodeFiles, [root]);
    const expected = await Promise.all(
      discovered.map(async (p) => {
        const base = { workspaceFolder: p.workspaceFolder, name: p.name, folder: p.folder };
        const r = 'error' in p ? p : await readStatus(nodeFiles, p.folder);
        if ('error' in r) return { ...base, error: r.error };
        return { ...base, status: { ...r, timeline: await readPlanTimelineFromFiles(nodeFiles, p.folder) } };
      }),
    );
    expect(reading.plans).toEqual(expected);
    expect(reading.plans.map((p) => p.name)).toEqual(['site-de-receitas']);
    expect(reading.ideas).toEqual(await discoverIdeas(nodeFiles, [root]));
    expect(reading.ideas.map((i) => i.title)).toEqual(['Dark mode']);
  });

  it("reads the project's size table next to the plans: the forecast says it used it", async () => {
    const dir = `${root}/agent_plans/recipes`;
    const tree = {
      [`${dir}/plan.json`]: '{"contract":1,"name":"recipes","source":null,"created":"2026-11-13T15:00Z"}',
      [`${dir}/phase-0-base/F0-01-a.md`]: 'Status: ready\nType: code\nSize: small\n\n# F0-01 - A\n',
      [`${root}/agent_plans/_sizes.tsv`]: 'small 1 2 3 4\n',
    };
    const [plan] = (await readPlans(modFiles(memoryFs(tree)), root)).plans;
    expect(plan && 'status' in plan ? plan.status.forecast : undefined).toMatchObject({ table: 'project', tokens: { min: 3, max: 4 } });
  });

  it("a broken plan.json is that plan's error, and the other plans are read", async () => {
    mkdirSync(join(root, 'agent_plans', 'broken'));
    writeFileSync(join(root, 'agent_plans', 'broken', 'plan.json'), '{ not json');
    const reading = await readPlans(modFiles(memoryFs(treeOf(root))), root);
    expect(reading.plans.map((p) => [p.name, 'error' in p ? p.error.code : 'status'])).toEqual([
      ['broken', 'notJson'],
      ['site-de-receitas', 'status'],
    ]);
  });

  it("a plan whose folder cannot be listed is that plan's error, as an exception", async () => {
    const tree = treeOf(root);
    const folder = `${root}/agent_plans/site-de-receitas`;
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const reading = await readPlans(modFiles(memoryFs(tree, { failures: { [folder]: denied } })), root);
    const [plan] = reading.plans;
    expect(plan && 'error' in plan ? plan.error : undefined).toEqual({ code: 'exception', args: ['EACCES: permission denied'] });
  });

  it('a plan folder that is a symbolic link is not followed, as node:fs Dirent.isDirectory() does not either', async () => {
    const linked = `${root}/agent_plans/site-de-receitas`;
    const reading = await readPlans(modFiles(memoryFs(treeOf(root), { links: [linked] })), root);
    expect(reading.plans).toEqual([]);
  });

  it('no agent_plans/: no plan, no idea and no inbox', async () => {
    expect(await readPlans(modFiles(memoryFs({ '/home/dev/project/README.md': '' })), '/home/dev/project')).toEqual({
      plans: [],
      ideas: [],
      inbox: [],
      runs: [],
      history: [],
    });
  });

  it('reads the newest journal of each plan, and none for a plan with no journal or in error', async () => {
    mkdirSync(join(root, 'agent_plans', 'broken'));
    writeFileSync(join(root, 'agent_plans', 'broken', 'plan.json'), '{ not json');
    const planFolder = join(root, 'agent_plans', 'site-de-receitas');
    const tree = treeOf(root);
    const quiet = await readPlans(modFiles(memoryFs(tree)), root);
    expect(quiet.runs.map((r) => [r.folder === planFolder, r.journal])).toEqual([
      [false, null],
      [true, null],
    ]);

    const fs = memoryFs({
      ...tree,
      [`${planFolder}/notes/run-2026-12-02.md`]: JOURNAL,
      [`${planFolder}/notes/run-2026-12-03.md`]: JOURNAL,
    });
    const reading = await readPlans(modFiles(fs), root);
    expect(reading.runs.map((r) => r.journal?.file ?? null)).toEqual([null, 'notes/run-2026-12-03.md']);
    // The older journal is never read (the status read and this one both go to the newest).
    expect(new Set(fs.readPaths.filter((p) => p.includes('/notes/run-')))).toEqual(new Set([`${planFolder}/notes/run-2026-12-03.md`]));
  });
});

const HOME = '/home/dev/project';
const ALPHA = `${HOME}/agent_plans/alpha`;
const BETA = `${HOME}/agent_plans/beta`;

/** A plan with a decision and a human task waiting on the owner, and a closed decision; another plan with none. */
function ownerTree(): Record<string, string> {
  return {
    [`${ALPHA}/plan.json`]: '{"contract":1,"name":"alpha","source":null,"created":"2026-11-13T15:00Z"}',
    [`${ALPHA}/phase-0-base/F0-01-store.md`]:
      'Status: ready\nType: decision\nTrack: base\n\n# F0-01 - Pick the store\n\n## Options\n\n- **SQLite** (recommended): one file. Cost: low.\n- **Postgres**: a server.\n',
    [`${ALPHA}/phase-0-base/F0-02-keys.md`]:
      'Status: ready\nType: human\nTrack: base\n\n# F0-02 - Create the keys\n\n## Steps\n\n1. Open the console.\n\n## Done when\n\n- [x] Key made\n- [ ] Key stored\n',
    [`${ALPHA}/phase-0-base/F0-03-old.md`]: 'Status: done\nType: decision\nTrack: base\n\n# F0-03 - Old choice\n',
    [`${ALPHA}/phase-0-base/F0-04-code.md`]: 'Status: ready\nType: code\nTrack: base\n\n# F0-04 - Code\n',
    [`${BETA}/plan.json`]: '{"contract":1,"name":"beta","source":null,"created":"2026-11-13T15:00Z"}',
    [`${BETA}/phase-0-base/F0-01-dig.md`]: 'Status: ready\nType: code\nTrack: base\n\n# F0-01 - Dig\n',
  };
}

describe('readPlans, the owner inbox', () => {
  it('each plan read brings its decision and human tasks waiting on the owner, with what each asks', async () => {
    const reading = await readPlans(modFiles(memoryFs(ownerTree())), HOME);
    expect(reading.inbox.map((p) => [p.name, 'items' in p ? p.items.map((i) => i.id) : 'error'])).toEqual([
      ['alpha', ['F0-01', 'F0-02']],
      ['beta', []],
    ]);
    const [alpha] = reading.inbox;
    const [decision, human] = alpha && 'items' in alpha ? alpha.items : [];
    expect(decision?.decision?.options.map((o) => [o.label, o.recommended])).toEqual([
      ['SQLite', true],
      ['Postgres', false],
    ]);
    expect([human?.human?.checkedCount, human?.human?.totalCount, human?.human?.steps]).toEqual([1, 2, ['Open the console.']]);
  });

  it('reads again only the files of the open decision and human tasks', async () => {
    const withInbox = memoryFs(ownerTree());
    await readPlans(modFiles(withInbox), HOME);
    const without = memoryFs(ownerTree());
    const files = modFiles(without);
    await Promise.all([
      discover(files, [HOME]).then((found) =>
        Promise.all(
          found.map(async (p) =>
            'error' in p ? p : [await readStatus(files, p.folder), await readPlanTimelineFromFiles(files, p.folder)],
          ),
        ),
      ),
      discoverIdeas(files, [HOME]),
    ]);
    expect(withInbox.calls.read - without.calls.read).toBe(2);
  });

  it("a plan in error has that error in the inbox, and the others' inbox is read", async () => {
    const tree = { ...ownerTree(), [`${BETA}/plan.json`]: '{ not json' };
    const reading = await readPlans(modFiles(memoryFs(tree)), HOME);
    expect(reading.inbox.map((p) => [p.name, 'error' in p ? p.error.code : p.items.length])).toEqual([
      ['alpha', 2],
      ['beta', 'notJson'],
    ]);
  });

  it("a task file that fails on the inbox's read is that plan's error, as an exception; the plan's status stands", async () => {
    const fs = memoryFs(ownerTree());
    const target = `${ALPHA}/phase-0-base/F0-02-keys.md`;
    let seen = 0;
    const flaky = {
      ...fs,
      read: async (path: string) => {
        if (path === target && ++seen > 1) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        return fs.read(path);
      },
    };
    const reading = await readPlans(modFiles(flaky), HOME);
    expect(reading.plans.map((p) => [p.name, 'status' in p])).toEqual([
      ['alpha', true],
      ['beta', true],
    ]);
    const [alpha] = reading.inbox;
    expect(alpha && 'error' in alpha ? alpha.error : undefined).toEqual({ code: 'exception', args: ['EIO: i/o error'] });
  });
});

const ARCHIVE = `${HOME}/agent_plans/_archive`;
const SUMMARY = [
  'Plan: gamma',
  'Started: 2026-11-01T10:00Z',
  'Finished: 2026-11-20T18:00Z',
  'Archived: 2026-11-21T09:00Z',
  'Phase 0: 2026-11-01T10:00Z 2026-11-10T12:00Z',
  'Tasks done: 9',
  'Tasks cancelled: 1',
  'Tasks abandoned: 0',
  'Subtasks: 2',
  'Escalations: 1',
  'Runs: 3',
  'Tokens: 120000',
  'PR: https://example.com/pull/7',
  '',
  '# gamma',
  '',
  'The store landed.',
  '',
].join('\n');

describe('readPlans, the timeline and the archive', () => {
  it('each plan read carries the events of its timeline, and a plan without one an empty list', async () => {
    const tree = {
      ...ownerTree(),
      [`${ALPHA}/notes/timeline.tsv`]: '2026-11-13T15:00Z\tclaim\tF0-04\ts1\t-\n2026-11-13T16:00Z\tclose\tF0-04\ts1\tabc123\n',
    };
    const reading = await readPlans(modFiles(memoryFs(tree)), HOME);
    const timelines = reading.plans.map((p) => ('status' in p ? p.status.timeline?.map((e) => [e.kind, e.tasks]) : 'error'));
    expect(timelines).toEqual([
      [
        ['claim', ['F0-04']],
        ['close', ['F0-04']],
      ],
      [],
    ]);
  });

  it("a timeline that fails to read leaves the plan's status standing, with no timeline", async () => {
    const fs = memoryFs(ownerTree());
    const target = `${ALPHA}/notes/timeline.tsv`;
    const failing = {
      ...fs,
      read: async (path: string) => {
        if (path === target) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        return fs.read(path);
      },
      exists: async (path: string) => (path === target ? true : fs.exists(path)),
    };
    const reading = await readPlans(modFiles(failing), HOME);
    const [alpha] = reading.plans;
    expect(alpha && 'status' in alpha ? alpha.status.timeline : 'error').toBeUndefined();
  });

  it('reads each archived plan with the data and the narrative of its SUMMARY.md, never mixed with the active ones', async () => {
    const tree = {
      ...ownerTree(),
      [`${ARCHIVE}/gamma/plan.json`]: '{"contract":1,"name":"gamma","source":null,"created":"2026-11-01T10:00Z"}',
      [`${ARCHIVE}/gamma/SUMMARY.md`]: SUMMARY,
      [`${ARCHIVE}/gamma/phase-0-base/F0-01-a.md`]: 'Status: done\nType: code\nTrack: base\n\n# F0-01 - A\n',
      [`${ARCHIVE}/delta/plan.json`]: '{"contract":1,"name":"delta","source":null,"created":"2026-11-01T10:00Z"}',
    };
    const fs = memoryFs(tree);
    const reading = await readPlans(modFiles(fs), HOME);
    expect(reading.plans.map((p) => p.name)).toEqual(['alpha', 'beta']);
    expect(reading.history.map((h) => [h.name, h.folder, h.summary?.tokens ?? null, h.narrative])).toEqual([
      ['delta', `${ARCHIVE}/delta`, null, ''],
      ['gamma', `${ARCHIVE}/gamma`, 120000, 'The store landed.'],
    ]);
    expect(reading.history[1]?.summary?.pr).toBe('https://example.com/pull/7');
    // Only the archive's plan.json and SUMMARY.md are read: none of an archived plan's tasks.
    expect(fs.readPaths.filter((p) => p.startsWith(ARCHIVE)).sort()).toEqual(
      [`${ARCHIVE}/delta/SUMMARY.md`, `${ARCHIVE}/delta/plan.json`, `${ARCHIVE}/gamma/SUMMARY.md`, `${ARCHIVE}/gamma/plan.json`].sort(),
    );
  });

  it('a SUMMARY.md that fails to read is an archived plan with no data, and the others are read', async () => {
    const tree = {
      ...ownerTree(),
      [`${ARCHIVE}/gamma/plan.json`]: '{"contract":1,"name":"gamma","source":null,"created":"2026-11-01T10:00Z"}',
      [`${ARCHIVE}/gamma/SUMMARY.md`]: SUMMARY,
    };
    const fs = memoryFs(tree);
    const target = `${ARCHIVE}/gamma/SUMMARY.md`;
    const failing = {
      ...fs,
      read: async (path: string) => {
        if (path === target) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        return fs.read(path);
      },
      exists: async (path: string) => (path === target ? true : fs.exists(path)),
    };
    const reading = await readPlans(modFiles(failing), HOME);
    expect(reading.history).toEqual([{ folder: `${ARCHIVE}/gamma`, name: 'gamma', summary: null, narrative: '' }]);
    expect(reading.plans.map((p) => p.name)).toEqual(['alpha', 'beta']);
  });
});

describe('statusMessage', () => {
  it('the plans as planView gives them, the ideas with no action yet, and the local hour of the read', async () => {
    const { folder: root, remove } = temporaryFolder();
    try {
      copyExample(root);
      const reading = await readPlans(modFiles(memoryFs(treeOf(root))), root);
      const when = new Date(2026, 10, 17, 9, 5);
      const strings = stringsFor('en');
      const message = statusMessage(reading, when, strings);
      expect(message).toEqual({
        type: 'status',
        plans: reading.plans.map((p) => planView(p, when, strings)),
        updated: '09:05',
        ideas: { items: [], actions: [] },
        history: [],
      });
    } finally {
      remove();
    }
  });
});
