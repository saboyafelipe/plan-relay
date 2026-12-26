// The parts of the forecast that the conformance cases do not reach from the outside: the default table
// against the text of the contract, the reading of the project file, a file layer that lists out of
// order and the validator keeping what the reader computes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateStatus } from './contract';
import type { Files } from './files';
import { DEFAULT_SIZE_TABLE, forecastOf, readSizeTable, type ForecastTask } from './forecast';
import { readStatus } from './status';

const CONTRACT = resolve(import.meta.dirname, '..', '..', 'contract', 'contract.md');

/** The files of a plan in memory, listed in the reverse of the order given. */
function memoryFiles(content: Record<string, string>): Files {
  return {
    async list(folder) {
      const entries = new Map<string, boolean>();
      for (const path of Object.keys(content)) {
        if (!path.startsWith(`${folder}/`)) continue;
        const [name = '', ...rest] = path.slice(folder.length + 1).split('/');
        entries.set(name, rest.length > 0);
      }
      if (entries.size === 0) return undefined;
      return [...entries].map(([name, directory]) => ({ name, directory })).reverse();
    },
    async read(file) {
      return content[file];
    },
    join: (...parts) => parts.join('/'),
  };
}

const task = (header: string, title: string) => `Status: ready\nType: code\n${header}\n# ${title}\n`;

describe('the size table', () => {
  it('is the one of the contract, «The size table»', () => {
    const section = readFileSync(CONTRACT, 'utf8').split('### The size table')[1]?.split('\n### ')[0] ?? '';
    const rows = [...section.matchAll(/^\| `(\w+)` \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)].map(
      ([, size, min, max, tokensMin, tokensMax]) => [
        size,
        {
          minutes: { min: Number(min), max: Number(max) },
          tokens: { min: Number(tokensMin), max: Number(tokensMax) },
        },
      ],
    );
    expect(Object.fromEntries(rows)).toStrictEqual(DEFAULT_SIZE_TABLE);
  });

  it('separates the fields of the project file by spaces and tabs only', () => {
    expect(readSizeTable('\t# note\r\n\n  small\t1  2 3 4  \r\n')).toStrictEqual({
      table: { ...DEFAULT_SIZE_TABLE, small: { minutes: { min: 1, max: 2 }, tokens: { min: 3, max: 4 } } },
      source: 'project',
    });
    for (const space of ['\u00a0', '\f', '\v']) {
      expect(readSizeTable(`small${space}1 2 3 4\n`)).toStrictEqual({ table: DEFAULT_SIZE_TABLE, source: 'invalid' });
    }
  });
});

describe('forecastOf', () => {
  const open: ForecastTask = {
    id: 'F1-01',
    state: 'ready',
    duplicated: false,
    type: 'code',
    tier: 'mid',
    size: 'small',
    repos: [],
    owns: [],
    blockedBy: [],
    unblocks: 0,
    started: '',
    finished: '',
  };

  it('gives nothing when no open task is sized', () => {
    const tasks = [
      { ...open, state: 'done' },
      { ...open, id: 'F1-02', type: 'human' },
      { ...open, id: 'F1-03', size: 'huge' },
    ];
    expect(forecastOf(tasks, false, undefined)).toBeUndefined();
  });

  it('keeps one line when more workers do not help', () => {
    const tasks = [open, { ...open, id: 'F1-02', blockedBy: ['F1-01'] }];
    expect(forecastOf(tasks, false, undefined)?.workers).toStrictEqual([{ workers: 1, minutes: { min: 10, max: 20 } }]);
  });
});

describe('readStatus', () => {
  const plan = (files: Record<string, string>) => readStatus(memoryFiles(files), '/agent_plans/p');

  it('orders the files of one id by the bytes of their path, whatever order the file layer lists', async () => {
    // In UTF-8 U+FF21 comes before U+1F600; in UTF-16 units it is the other way round.
    const names = ['F1-01-a.md', 'F1-01-b.md', 'F1-01-\uff21.md', 'F1-01-\u{1f600}.md'];
    const got = await plan(Object.fromEntries(names.map((n) => [`/agent_plans/p/phase-1-x/${n}`, task('Size: small', n)])));
    expect('tasks' in got && got.tasks.map((t) => t.file)).toStrictEqual(names.map((n) => `phase-1-x/${n}`));
  });

  it('has a size and a forecast that the validator keeps', async () => {
    const got = await plan({
      '/agent_plans/_sizes.tsv': 'small 1 2 3 4\n',
      '/agent_plans/p/phase-1-x/F1-01-a.md': task('Size: small', 'A'),
      '/agent_plans/p/phase-1-x/F1-02-b.md': task('Size: huge', 'B'),
    });
    if ('error' in got) throw new Error(JSON.stringify(got.error));
    expect(got.tasks.map((t) => t.size)).toStrictEqual(['small', 'huge']);
    expect(got.forecast).toStrictEqual({
      workers: [{ workers: 1, minutes: { min: 1, max: 2 } }],
      tokens: { min: 3, max: 4 },
      owner: [],
      unsized: ['F1-02'],
      corrected: { minutes: [], tokens: [] },
      table: 'project',
    });
    expect(validateStatus(JSON.parse(JSON.stringify(got)))).toStrictEqual(got);
  });
});
