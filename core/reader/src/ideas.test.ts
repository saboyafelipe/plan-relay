import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  discoverIdeas,
  formatIdeaDate,
  formatIdeaMarkdown,
  isValidIdeaSlug,
  normalizeIdeaQuestions,
  normalizeIdeaSlug,
  readIdea,
  type DiscoveredIdea,
} from './ideas';
import { createIdea, nodeFiles } from './node';
import type { Files } from './files';

function inMemory(tree: Record<string, string | null>): Files {
  // `null` marks a folder; text, a file. Paths with `/`.
  return {
    join: (...p) => p.join('/'),
    async list(folder) {
      const children = new Map<string, boolean>();
      let exists = false;
      for (const [path, content] of Object.entries(tree)) {
        if (path === folder) exists = true;
        if (!path.startsWith(folder + '/')) continue;
        exists = true;
        const rest = path.slice(folder.length + 1).split('/');
        children.set(rest[0] ?? '', rest.length > 1 || content === null);
      }
      return exists ? [...children].map(([name, directory]) => ({ name, directory })) : undefined;
    },
    async read(file) {
      const v = tree[file];
      return typeof v === 'string' ? v : undefined;
    },
  };
}

const HEADER = 'Status: open\nCreated: 2026-11-14T10:00Z\nOpen questions: 2\n\n# Exportar o plano\n\ncorpo\n';

describe('readIdea', () => {
  it('reads the whole header', () => {
    expect(readIdea(HEADER, 'exportar')).toEqual({
      slug: 'exportar',
      title: 'Exportar o plano',
      status: 'open',
      created: '2026-11-14T10:00Z',
      openQuestions: 2,
      plan: null,
    });
  });

  it('each valid status', () => {
    for (const s of ['open', 'refining', 'ready']) {
      expect(readIdea(`Status: ${s}\n\n# T\n`, 'x').status).toBe(s);
    }
  });

  it('mapped carries the Plan:', () => {
    const i = readIdea('Status: mapped\nPlan: agent_plans/novo\n\n# T\n', 'x');
    expect(i).toMatchObject({ status: 'mapped', plan: 'agent_plans/novo' });
  });

  it('Plan: outside mapped is ignored', () => {
    expect(readIdea('Status: ready\nPlan: agent_plans/novo\n\n# T\n', 'x').plan).toBeNull();
  });

  it('mapped without Plan: gives a null plan', () => {
    expect(readIdea('Status: mapped\n\n# T\n', 'x')).toMatchObject({ status: 'mapped', plan: null });
  });

  it('a repeated key counts the last', () => {
    const i = readIdea('Status: ready\nStatus: open\nOpen questions: 1\nOpen questions: 5\n\n# T\n', 'x');
    expect(i).toMatchObject({ status: 'open', openQuestions: 5 });
  });

  it('an unknown key and blank lines in the header are ignored', () => {
    const i = readIdea('Status: open\n\nOutra: 1\nCreated: 2026-11-14T10:00Z\n\n# T\n', 'x');
    expect(i).toMatchObject({ status: 'open', created: '2026-11-14T10:00Z' });
  });

  it('without `# ` the title is the slug', () => {
    expect(readIdea('Status: open\nOpen questions: 0\n', 'meu-slug').title).toBe('meu-slug');
  });

  it('after the title nothing is header', () => {
    const i = readIdea('Status: open\n\n# T\nOpen questions: 9\nCreated: 2026-11-14T10:00Z\n', 'x');
    expect(i).toMatchObject({ openQuestions: null, created: null });
  });

  it('a malformed or missing Created: gives a null date', () => {
    expect(readIdea('Status: open\nCreated: ontem\n\n# T\n', 'x').created).toBeNull();
    expect(readIdea('Status: open\nCreated: 2026-11-14\n\n# T\n', 'x').created).toBeNull();
    expect(readIdea('Status: open\n\n# T\n', 'x').created).toBeNull();
  });

  it('a non-numeric or missing Open questions: gives null; zero is zero', () => {
    expect(readIdea('Status: open\nOpen questions: muitas\n\n# T\n', 'x').openQuestions).toBeNull();
    expect(readIdea('Status: open\nOpen questions: -1\n\n# T\n', 'x').openQuestions).toBeNull();
    expect(readIdea('Status: open\nOpen questions: 1.5\n\n# T\n', 'x').openQuestions).toBeNull();
    expect(readIdea('Status: open\n\n# T\n', 'x').openQuestions).toBeNull();
    expect(readIdea('Status: open\nOpen questions: 0\n\n# T\n', 'x').openQuestions).toBe(0);
  });

  it('an invalid or missing Status: gives invalid with the text read', () => {
    const a = readIdea('Status: pronto\n\n# T\n', 'x');
    expect(a).toMatchObject({ status: 'invalid', text: 'Status: pronto\n\n# T\n' });
    const b = readIdea('Created: 2026-11-14T10:00Z\n\n# T\n', 'x');
    expect(b).toMatchObject({ status: 'invalid', created: '2026-11-14T10:00Z', title: 'T' });
    expect(b.text).toBeDefined();
  });

  it('the text only comes when invalid', () => {
    expect(readIdea(HEADER, 'x')).not.toHaveProperty('text');
  });

  it('CRLF does not enter the value', () => {
    const i = readIdea('Status: open\r\nOpen questions: 3\r\n\r\n# T\r\n', 'x');
    expect(i).toMatchObject({ status: 'open', openQuestions: 3, title: 'T' });
  });
});

describe('discoverIdeas', () => {
  const ROOT = '/w/agent_plans/_ideas';

  it('reads the ideas of each folder, ordered by folder and slug', async () => {
    const files = inMemory({
      [`${ROOT}/b.md`]: HEADER,
      [`${ROOT}/a.md`]: 'Status: ready\nOpen questions: 0\n\n# A\n',
      '/v/agent_plans/_ideas/c.md': HEADER,
    });
    const r = await discoverIdeas(files, ['/w', '/v']);
    expect(r.map((i: DiscoveredIdea) => [i.folder, i.slug, i.file])).toEqual([
      ['/w', 'a', `${ROOT}/a.md`],
      ['/w', 'b', `${ROOT}/b.md`],
      ['/v', 'c', '/v/agent_plans/_ideas/c.md'],
    ]);
    expect(r[0]).toMatchObject({ title: 'A', status: 'ready', openQuestions: 0 });
  });

  it('a file starting with _ or ., a non-.md file and a folder are not ideas', async () => {
    const files = inMemory({
      [`${ROOT}/_template.md`]: HEADER,
      [`${ROOT}/.oculta.md`]: HEADER,
      [`${ROOT}/nota.txt`]: HEADER,
      [`${ROOT}/sub/x.md`]: HEADER,
      [`${ROOT}/boa.md`]: HEADER,
    });
    const r = await discoverIdeas(files, ['/w']);
    expect(r.map((i) => i.slug)).toEqual(['boa']);
  });

  it('a missing _ideas/ gives an empty list', async () => {
    expect(await discoverIdeas(inMemory({ '/w/agent_plans/p/plan.json': '{}' }), ['/w'])).toEqual([]);
    expect(await discoverIdeas(inMemory({}), ['/w'])).toEqual([]);
  });

  it('an unreadable _ideas/ becomes one invalid entry with the error, not an empty list', async () => {
    const base = inMemory({ [`${ROOT}/x.md`]: HEADER, '/v/agent_plans/_ideas/y.md': HEADER });
    const files: Files = {
      ...base,
      async list(folder) {
        if (folder === ROOT) throw new Error('EACCES');
        return base.list(folder);
      },
    };
    const r = await discoverIdeas(files, ['/w', '/v']);
    expect(r.map((i) => [i.folder, i.slug, i.status])).toEqual([
      ['/w', '_ideas', 'invalid'],
      ['/v', 'y', 'open'],
    ]);
    expect(r[0]).toMatchObject({ file: ROOT, text: 'EACCES' });
  });

  it('an invalid idea appears with the text read', async () => {
    const files = inMemory({ [`${ROOT}/x.md`]: 'sem cabeçalho\n' });
    const [i] = await discoverIdeas(files, ['/w']);
    expect(i).toMatchObject({ slug: 'x', status: 'invalid', title: 'x', text: 'sem cabeçalho\n' });
  });

  it('an unreadable file becomes invalid and does not bring the list down', async () => {
    const base = inMemory({ [`${ROOT}/x.md`]: HEADER, [`${ROOT}/y.md`]: HEADER });
    const files: Files = {
      ...base,
      async read(a) {
        if (a.endsWith('x.md')) throw new Error('EACCES');
        return base.read(a);
      },
    };
    const r = await discoverIdeas(files, ['/w']);
    expect(r.map((i) => [i.slug, i.status])).toEqual([
      ['x', 'invalid'],
      ['y', 'open'],
    ]);
    expect(r[0]?.text).toBe('EACCES');
  });
});

describe('idea slug and markdown helpers', () => {
  it('normalizes titles into lowercase ASCII hyphenated slugs', () => {
    expect(normalizeIdeaSlug('Captura rápida de ideia!')).toBe('captura-rapida-de-ideia');
    expect(normalizeIdeaSlug('  Exportar CSV (v2) — Painel  ')).toBe('exportar-csv-v2-painel');
    expect(normalizeIdeaSlug('___leading and trailing---')).toBe('leading-and-trailing');
    expect(normalizeIdeaSlug('!!! --- ???')).toBe('');
  });

  it('validates idea slugs strictly against contract rules and traversal', () => {
    expect(isValidIdeaSlug('a')).toBe(true);
    expect(isValidIdeaSlug('exportar-csv-v2')).toBe(true);
    for (const bad of ['', '   ', '_template', '.hidden', '../evil', 'a/b', 'a\\b', 'foo.md', '-lead', 'trail-', 'a--b', 'Upper', 'café']) {
      expect(isValidIdeaSlug(bad), bad).toBe(false);
    }
  });

  it('normalizes questions from strings or arrays and strips list markers', () => {
    expect(normalizeIdeaQuestions(undefined)).toEqual([]);
    expect(normalizeIdeaQuestions(' - First question?\r\n\r\n2. Second question?\n* Third\n')).toEqual([
      'First question?',
      'Second question?',
      'Third',
    ]);
    expect(normalizeIdeaQuestions(['  - Alpha  ', '', 'Beta'])).toEqual(['Alpha', 'Beta']);
  });

  it('formats UTC dates and localized markdown with open-questions marker', () => {
    const now = new Date('2026-12-03T04:05:00Z');
    expect(formatIdeaDate(now)).toBe('2026-12-03T04:05Z');

    const pt = formatIdeaMarkdown({
      title: 'Captura rápida\nno painel',
      summary: 'Criar ideias direto da aba.',
      questions: ['Qual formato?', '- Aceitar resumo opcional?'],
      language: 'pt-BR',
      now,
    });
    expect(pt).toBe(
      [
        'Status: open',
        'Created: 2026-12-03T04:05Z',
        'Open questions: 2',
        '',
        '# Captura rápida no painel',
        '',
        'Criar ideias direto da aba.',
        '',
        '## Decisões',
        '',
        '## Perguntas em aberto',
        '<!-- open-questions -->',
        '',
        '- Qual formato?',
        '- Aceitar resumo opcional?',
        '',
      ].join('\n'),
    );

    const en = formatIdeaMarkdown({
      title: 'Quick capture',
      language: 'fr',
      now,
    });
    expect(en).toBe(
      [
        'Status: open',
        'Created: 2026-12-03T04:05Z',
        'Open questions: 0',
        '',
        '# Quick capture',
        '',
        '## Decisions',
        '',
        '## Open questions',
        '<!-- open-questions -->',
        '',
      ].join('\n'),
    );
  });
});

describe('createIdea', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'plan-relay-create-idea-'));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('creates agent_plans/_ideas/<slug>.md, derives slug when omitted, and reads back cleanly via discoverIdeas', async () => {
    const now = new Date('2026-12-03T04:10:00Z');
    const first = await createIdea({
      workspaceDir: tempDir,
      title: 'Captura rápida no painel',
      summary: 'Permitir criar ideia sem conversa.',
      questions: ['Suportar rascunho?', 'Validar slug?'],
      language: 'pt-BR',
      now,
    });

    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.relativePath).toBe('agent_plans/_ideas/captura-rapida-no-painel.md');
    expect(first.idea).toMatchObject({
      folder: tempDir,
      slug: 'captura-rapida-no-painel',
      title: 'Captura rápida no painel',
      status: 'open',
      created: '2026-12-03T04:10Z',
      openQuestions: 2,
      plan: null,
    });

    const written = await readFile(first.idea.file, 'utf8');
    expect(written).toContain('<!-- open-questions -->');
    expect(written).toContain('## Perguntas em aberto');

    const second = await createIdea({
      workspaceDir: tempDir,
      title: 'Export CSV',
      slug: 'export-csv',
      language: 'en',
      now,
    });
    expect(second.ok).toBe(true);

    const discovered = await discoverIdeas(nodeFiles, [tempDir]);
    expect(discovered.map((i) => [i.slug, i.status, i.openQuestions, i.title])).toEqual([
      ['captura-rapida-no-painel', 'open', 2, 'Captura rápida no painel'],
      ['export-csv', 'open', 0, 'Export CSV'],
    ]);
  });

  it('rejects empty titles, invalid slugs, and path traversal without creating files', async () => {
    const emptyTitle = await createIdea({ workspaceDir: tempDir, title: '   ' });
    expect(emptyTitle).toMatchObject({ ok: false, code: 'invalid_title' });

    const unslugifiable = await createIdea({ workspaceDir: tempDir, title: '!!!' });
    expect(unslugifiable).toMatchObject({ ok: false, code: 'invalid_slug' });

    for (const badSlug of ['../outside', 'sub/idea', 'a\\b', '_template', '.hidden', 'Bad Slug', '']) {
      const res = await createIdea({ workspaceDir: tempDir, title: 'Valid title', slug: badSlug });
      expect(res, badSlug).toMatchObject({ ok: false, code: 'invalid_slug' });
    }

    expect(await discoverIdeas(nodeFiles, [tempDir])).toEqual([]);
  });

  it('refuses collisions without overwriting existing idea files', async () => {
    const created = await createIdea({
      workspaceDir: tempDir,
      title: 'Original idea',
      slug: 'same-slug',
      summary: 'Keep me intact.',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const before = await readFile(created.idea.file, 'utf8');

    const collision = await createIdea({
      workspaceDir: tempDir,
      title: 'Different title',
      slug: 'same-slug',
      summary: 'Should not overwrite.',
    });
    expect(collision).toMatchObject({ ok: false, code: 'already_exists' });
    expect(await readFile(created.idea.file, 'utf8')).toBe(before);
  });

  it('returns io_error when workspaceDir is missing or not a directory', async () => {
    const missing = await createIdea({ workspaceDir: join(tempDir, 'missing'), title: 'Test' });
    expect(missing).toMatchObject({ ok: false, code: 'io_error' });

    const filePath = join(tempDir, 'not-a-dir');
    await writeFile(filePath, 'x', 'utf8');
    const notDir = await createIdea({ workspaceDir: filePath, title: 'Test' });
    expect(notDir).toMatchObject({ ok: false, code: 'io_error' });
  });
});
