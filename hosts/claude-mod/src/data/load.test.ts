import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stringsFor } from '@plan-relay/i18n';
import { planView } from '@plan-relay/panel/model';
import { discover, discoverIdeas, readStatus } from '@plan-relay/reader';
import { nodeFiles } from '@plan-relay/reader/node';
import { copyExample, temporaryFolder } from '@plan-relay/reader/testing';
import { memoryFs } from '../testing/fs';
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
        return 'error' in r ? { ...base, error: r.error } : { ...base, status: r };
      }),
    );
    expect(reading.plans).toEqual(expected);
    expect(reading.plans.map((p) => p.name)).toEqual(['site-de-receitas']);
    expect(reading.ideas).toEqual(await discoverIdeas(nodeFiles, [root]));
    expect(reading.ideas.map((i) => i.title)).toEqual(['Dark mode']);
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

  it('no agent_plans/: no plan and no idea', async () => {
    expect(await readPlans(modFiles(memoryFs({ '/home/dev/project/README.md': '' })), '/home/dev/project')).toEqual({
      plans: [],
      ideas: [],
    });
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
      });
    } finally {
      remove();
    }
  });
});
