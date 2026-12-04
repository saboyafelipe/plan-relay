import { stringsFor } from '@plan-relay/i18n';
import type { Files } from './files';
import { readPlanInboxFromFiles } from './inbox';
import { resolveDecision, updateHuman, type InboxGraphTask } from './inbox-edit';
import { readStatus } from './status';

function inMemory(tree: Record<string, string | null>): Files {
  return {
    join: (...parts) => parts.join('/'),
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

function makeTask(overrides: Partial<InboxGraphTask> & Pick<InboxGraphTask, 'id'>): InboxGraphTask {
  return {
    title: `Task ${overrides.id}`,
    status: 'ready',
    type: 'decision',
    blocked_by: [],
    file: `phase-1/${overrides.id}.md`,
    started: null,
    ...overrides,
  };
}

const FIXED_NOW = new Date('2026-12-03T04:15:00Z');

describe('resolveDecision', () => {
  it('validates preconditions (not found, duplicate ID, type, status, blockers, choice, reason)', () => {
    const decisionMd = [
      'Status: ready',
      'Type: decision',
      '',
      '# F1-02 - Choose transport',
      '',
      '## Options',
      '- **A (recommended).** Polling — simple. Cost: low. Consequence: 500ms lag.',
      '- **B.** WebSocket — instant.',
      '',
      '## Done when',
      '- [ ] Decision recorded.',
      '',
    ].join('\n');

    const tasks: InboxGraphTask[] = [
      makeTask({ id: 'F1-01', status: 'done', type: 'code' }),
      makeTask({ id: 'F1-02', status: 'ready', type: 'decision', blocked_by: ['F1-01'] }),
      makeTask({ id: 'F1-03', status: 'ready', type: 'human' }),
      makeTask({ id: 'F1-04', status: 'done', type: 'decision' }),
      makeTask({ id: 'F1-05', status: 'cancelled', type: 'decision' }),
      makeTask({ id: 'F1-06', status: 'abandoned', type: 'decision' }),
      makeTask({ id: 'F1-07', status: 'draft', type: 'decision' }),
      makeTask({ id: 'F1-08', status: 'ready', type: 'decision', blocked_by: ['F1-07'] }),
      makeTask({ id: 'F1-09', status: 'ready', type: 'decision', blocked_by: ['F9-99'] }),
      makeTask({ id: 'F1-10', status: 'ready', type: 'decision', file: 'phase-1/F1-10-a.md' }),
      makeTask({ id: 'F1-10', status: 'ready', type: 'decision', file: 'phase-2/F1-10-b.md' }),
      makeTask({ id: 'F1-11', status: 'ready', type: 'decision', blocked_by: ['F1-10'] }),
    ];

    const texts = new Map<string, string>([
      ['phase-1/F1-02.md', decisionMd],
      ['phase-1/F1-03.md', 'Status: ready\nType: human\n\n# F1-03 - Manual\n'],
      ['phase-1/F1-04.md', 'Status: done\nType: decision\n\n# F1-04 - Done\n'],
      ['phase-1/F1-05.md', 'Status: cancelled\nType: decision\n\n# F1-05 - Cancelled\n'],
      ['phase-1/F1-06.md', 'Status: abandoned\nType: decision\n\n# F1-06 - Abandoned\n'],
      ['phase-1/F1-07.md', 'Status: draft\nType: decision\n\n# F1-07 - Draft\n'],
      ['phase-1/F1-08.md', decisionMd],
      ['phase-1/F1-09.md', decisionMd],
      ['phase-1/F1-10-a.md', decisionMd],
      ['phase-2/F1-10-b.md', decisionMd],
      ['phase-1/F1-11.md', decisionMd],
    ]);

    const plan = { name: 'demo', language: 'en', profile: 'full', tasks };

    expect(resolveDecision(plan, texts, 'F9-99', { optionId: 'a' }, FIXED_NOW)).toEqual({
      refusal: { key: 'task.notFound', args: ['F9-99'] },
    });
    expect(resolveDecision(plan, texts, 'F1-10', { optionId: 'a' }, FIXED_NOW)).toEqual({
      refusal: { key: 'task.ambiguousId', args: ['F1-10', 'phase-1/F1-10-a.md, phase-2/F1-10-b.md'] },
    });
    expect(resolveDecision(plan, texts, 'F1-03', { optionId: 'a' }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.wrongType', args: ['F1-03', 'human', 'decision'] },
    });
    for (const [id, st] of [
      ['F1-04', 'done'],
      ['F1-05', 'cancelled'],
      ['F1-06', 'abandoned'],
      ['F1-07', 'draft'],
    ] as const) {
      expect(resolveDecision(plan, texts, id, { optionId: 'a' }, FIXED_NOW)).toEqual({
        refusal: { key: 'inbox.notActionableStatus', args: [id, st] },
      });
    }
    expect(resolveDecision(plan, texts, 'F1-08', { optionId: 'a' }, FIXED_NOW)).toEqual({
      refusal: { key: 'task.stillWaiting', args: ['F1-08', ' F1-07'] },
    });
    expect(resolveDecision(plan, texts, 'F1-09', { optionId: 'a' }, FIXED_NOW)).toEqual({
      refusal: { key: 'task.stillWaiting', args: ['F1-09', ' F9-99'] },
    });
    expect(resolveDecision(plan, texts, 'F1-11', { optionId: 'a' }, FIXED_NOW)).toEqual({
      refusal: { key: 'task.stillWaiting', args: ['F1-11', ' F1-10'] },
    });

    expect(resolveDecision(plan, texts, 'F1-02', { optionId: 'missing' }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.invalidChoice', args: [] },
    });
    expect(resolveDecision(plan, texts, 'F1-02', { customChoice: '---' }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.invalidChoice', args: [] },
    });
    expect(resolveDecision(plan, texts, 'F1-02', {}, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.invalidChoice', args: [] },
    });
    expect(resolveDecision(plan, texts, 'F1-02', { optionId: 'a', reason: 'aaa' }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.invalidReason', args: [] },
    });
  });

  it('resolves a prepared decision in a full pt-BR plan, updates spec/decisions.md and ## Log, and passes readStatus', async () => {
    const planDir = '/ws/agent_plans/demo-full';
    const tree: Record<string, string | null> = {
      [`${planDir}/plan.json`]: JSON.stringify({
        contract: 1,
        name: 'demo-full',
        source: null,
        created: '2026-12-01T10:00Z',
        language: 'pt-BR',
        profile: 'full',
      }),
      [`${planDir}/spec/decisions.md`]: [
        '# Decisões — demo-full',
        '',
        '## D01 — Base inicial (2026-12-01)',
        '- **Escolha:** TypeScript.',
        '- **Motivo:** segurança de tipos.',
        '',
      ].join('\n'),
      [`${planDir}/phase-1/PHASE.md`]: '# Fase 1\n',
      [`${planDir}/phase-1/F1-01-base.md`]: 'Status: done\nType: code\n\n# F1-01 - Base\n\n## Done when\n- [x] Ok\n',
      [`${planDir}/phase-1/F1-02-transport.md`]: [
        'Status: in-progress',
        'Started: 2026-12-03T02:00Z',
        'Type: decision',
        'Track: mcp',
        'Tier: senior',
        'Blocked by: F1-01',
        '',
        '# F1-02 - Escolher transporte',
        '',
        '## Objetivo',
        '',
        'Escolher o canal entre painel e servidor.',
        '',
        '## Done when',
        '',
        '- [ ] Decisão registrada em `spec/decisions.md`.',
        '- [ ] `## Log` preenchido.',
        '',
        '## Log',
        '',
        '### 2026-12-03 — sessão 1 (piloto)',
        '- Opções:',
        '  - **A (recomendada).** Polling leve — simples e seguro. Custo: baixo. Consequência: até 500 ms.',
        '  - **B.** WebSocket — instantâneo.',
        '- Next step: Waiting on owner: escolher entre A e B',
        '',
      ].join('\n'),
      [`${planDir}/phase-1/F1-03-follow.md`]: [
        'Status: ready',
        'Type: code',
        'Blocked by: F1-02',
        '',
        '# F1-03 - Implementar cliente',
        '',
        '## Done when',
        '- [ ] Feito',
        '',
      ].join('\n'),
    };

    const statusBefore = await readStatus(inMemory(tree), planDir);
    expect('error' in statusBefore).toBe(false);
    if ('error' in statusBefore) return;

    const texts = new Map<string, string>();
    for (const t of statusBefore.tasks) {
      texts.set(t.file, tree[`${planDir}/${t.file}`]!);
    }
    texts.set('spec/decisions.md', tree[`${planDir}/spec/decisions.md`]!);

    const res = resolveDecision(
      {
        name: statusBefore.name,
        language: statusBefore.language,
        profile: statusBefore.profile,
        tasks: statusBefore.tasks,
      },
      texts,
      'F1-02',
      { optionId: 'a', reason: 'Baixo risco no sandbox' },
      FIXED_NOW,
    );

    expect('refusal' in res).toBe(false);
    if ('refusal' in res) return;

    expect(res.decisionId).toBe('D02');
    expect(res.targetFile).toBe('spec/decisions.md');
    expect(res.finished).toBe('2026-12-03T04:15Z');
    expect([...res.files.keys()].sort()).toEqual(['phase-1/F1-02-transport.md', 'spec/decisions.md']);

    const newDecisions = res.files.get('spec/decisions.md')!;
    expect(newDecisions).toContain('## D01 — Base inicial (2026-12-01)');
    expect(newDecisions).toContain('## D02 — Escolher transporte (2026-12-03)');
    expect(newDecisions).toContain('- **Task:** F1-02');
    expect(newDecisions).toContain('- **Escolha:** A — Polling leve — simples e seguro.');
    expect(newDecisions).toContain('- **Motivo:** Baixo risco no sandbox');

    const newTask = res.files.get('phase-1/F1-02-transport.md')!;
    expect(newTask).toContain('Status: done\nStarted: 2026-12-03T02:00Z\nFinished: 2026-12-03T04:15Z\n');
    expect(newTask).not.toContain('- [ ]');
    expect(newTask).toContain('- [x] Decisão registrada em `spec/decisions.md`.');
    expect(newTask).toContain('- [x] `## Log` preenchido.');
    expect(newTask).toContain('### 2026-12-03 — Inbox do Dono');
    expect(newTask).toContain('- Next step: —');

    for (const [rel, content] of res.files) {
      tree[`${planDir}/${rel}`] = content;
    }

    const statusAfter = await readStatus(inMemory(tree), planDir);
    expect('error' in statusAfter).toBe(false);
    if ('error' in statusAfter) return;

    const f102 = statusAfter.tasks.find((t) => t.id === 'F1-02');
    const f103 = statusAfter.tasks.find((t) => t.id === 'F1-03');
    expect(f102).toMatchObject({
      status: 'done',
      group: 'done',
      started: '2026-12-03T02:00Z',
      finished: '2026-12-03T04:15Z',
      next_step: '—',
    });
    expect(f103?.group).toBe('available');

    const inboxAfter = await readPlanInboxFromFiles(inMemory(tree), planDir, statusAfter);
    expect('error' in inboxAfter).toBe(false);
    if (!('error' in inboxAfter)) {
      expect(inboxAfter.items).toEqual([]);
    }
  });

  it('creates spec/decisions.md when missing in a full plan and supports custom choice without explicit reason', () => {
    const taskText = ['Status: ready', 'Type: decision', '', '# F1-01 - Pick cache', '', '## Done when', '- [ ] Choice recorded.', ''].join(
      '\n',
    );

    const plan = {
      name: 'fresh-full',
      language: 'en',
      profile: 'full',
      tasks: [makeTask({ id: 'F1-01', title: 'Pick cache', status: 'ready', type: 'decision', file: 'phase-1/F1-01.md' })],
    };
    const texts = new Map<string, string>([['phase-1/F1-01.md', taskText]]);

    const res = resolveDecision(plan, texts, 'F1-01', { customChoice: 'In-memory LRU with 5s TTL' }, FIXED_NOW);
    expect('refusal' in res).toBe(false);
    if ('refusal' in res) return;

    expect(res.decisionId).toBe('D01');
    expect(res.targetFile).toBe('spec/decisions.md');
    const decisionsDoc = res.files.get('spec/decisions.md')!;
    expect(decisionsDoc).toContain('# Decisions — fresh-full');
    expect(decisionsDoc).toContain('## D01 — Pick cache (2026-12-03)');
    expect(decisionsDoc).toContain('- **Choice:** In-memory LRU with 5s TTL');
    expect(decisionsDoc).toContain(`- **Reason:** ${stringsFor('en').t('inbox.defaultDecisionReason')}`);

    const updatedTask = res.files.get('phase-1/F1-01.md')!;
    expect(updatedTask).toContain('Status: done\nFinished: 2026-12-03T04:15Z\n');
    expect(updatedTask).not.toContain('Started:');
    expect(updatedTask).toContain('## Log\n\n### 2026-12-03 — Owner Inbox');
  });

  it('writes decisions into PLAN.md ## Decisões / ## Decisions in lean profile and preserves CRLF', () => {
    const planMdWithSection = [
      '# Lean App',
      '',
      '## Princípios',
      '- Keep it small.',
      '',
      '## Decisões',
      '- Existente: usar JSON.',
      '',
      '## Fora de escopo',
      '- Cloud sync.',
      '',
    ].join('\r\n');

    const taskCrlf = [
      'Type: decision',
      'Status: ready',
      'Status: ready',
      '',
      '# F1-02 - Auth mode',
      '',
      '## Done when',
      '- [ ] Registered.',
      '',
    ].join('\r\n');

    const plan = {
      name: 'lean-app',
      language: 'pt-BR',
      profile: 'lean',
      tasks: [makeTask({ id: 'F1-02', title: 'Auth mode', status: 'ready', type: 'decision', file: 'phase-1/F1-02.md' })],
    };

    const resWithSec = resolveDecision(
      plan,
      new Map([
        ['phase-1/F1-02.md', taskCrlf],
        ['PLAN.md', planMdWithSection],
      ]),
      'F1-02',
      { customChoice: 'Token local', reason: 'Zero dependências externas' },
      FIXED_NOW,
    );
    expect('refusal' in resWithSec).toBe(false);
    if ('refusal' in resWithSec) return;

    expect(resWithSec.targetFile).toBe('PLAN.md');
    expect(resWithSec.decisionId).toBe('F1-02');
    const outPlan = resWithSec.files.get('PLAN.md')!;
    expect(outPlan).toContain('\r\n');
    expect(outPlan.indexOf('### F1-02 — Auth mode (2026-12-03)')).toBeGreaterThan(outPlan.indexOf('- Existente: usar JSON.'));
    expect(outPlan.indexOf('### F1-02 — Auth mode (2026-12-03)')).toBeLessThan(outPlan.indexOf('## Fora de escopo'));

    const outTask = resWithSec.files.get('phase-1/F1-02.md')!;
    expect(outTask).toContain('\r\n');
    expect(outTask).toContain('Type: decision\r\nStatus: ready\r\nStatus: done\r\nFinished: 2026-12-03T04:15Z\r\n');

    // Lean plan without a Decisions section yet inserts one before Out of scope.
    const planMdNoSection = ['# Lean En', '', '## Principles', '- Fast.', '', '## Out of scope', '- Mobile.', ''].join('\n');
    const resNoSec = resolveDecision(
      { ...plan, language: 'en' },
      new Map([
        ['phase-1/F1-02.md', taskCrlf.replace(/\r\n/g, '\n')],
        ['PLAN.md', planMdNoSection],
      ]),
      'F1-02',
      { choice: 'Local token', reason: 'No remote dependency' },
      FIXED_NOW,
    );
    expect('refusal' in resNoSec).toBe(false);
    if (!('refusal' in resNoSec)) {
      const updatedPlan = resNoSec.files.get('PLAN.md')!;
      expect(updatedPlan.indexOf('## Decisions')).toBeGreaterThan(updatedPlan.indexOf('- Fast.'));
      expect(updatedPlan.indexOf('## Decisions')).toBeLessThan(updatedPlan.indexOf('## Out of scope'));
      expect(updatedPlan).toContain('### F1-02 — Auth mode (2026-12-03)');
    }

    // Lean plan with missing PLAN.md creates it cleanly.
    const resMissingPlan = resolveDecision(
      { ...plan, language: 'en' },
      new Map([['phase-1/F1-02.md', taskCrlf.replace(/\r\n/g, '\n')]]),
      'F1-02',
      { customChoice: 'OAuth PKCE' },
      FIXED_NOW,
    );
    expect('refusal' in resMissingPlan).toBe(false);
    if (!('refusal' in resMissingPlan)) {
      const createdPlan = resMissingPlan.files.get('PLAN.md')!;
      expect(createdPlan).toContain('# lean-app');
      expect(createdPlan).toContain('## Decisions');
      expect(createdPlan).toContain('- **Choice:** OAuth PKCE');
    }

    // Lean plan without ## Out of scope appends ## Decisions at the end, and `choice` matches prepared option by label/id.
    const taskWithOptions = [
      'Status: ready',
      'Type: decision',
      '',
      '# F1-02 - Auth mode',
      '',
      '## Options',
      '- **A.** Token local — simple. Consequence: offline only.',
      '- **B.** OAuth — remote.',
      '',
      '## Done when',
      '- [ ] Registered.',
      '',
    ].join('\n');
    const resChoiceMatch = resolveDecision(
      { ...plan, language: 'en' },
      new Map([
        ['phase-1/F1-02.md', taskWithOptions],
        ['PLAN.md', '# Lean End\n\n## Overview\n- Simple.\n'],
      ]),
      'F1-02',
      { choice: 'a' },
      FIXED_NOW,
    );
    expect('refusal' in resChoiceMatch).toBe(false);
    if (!('refusal' in resChoiceMatch)) {
      expect(resChoiceMatch.choice).toBe('A — Token local — simple.');
      expect(resChoiceMatch.reason).toBe('offline only');
      expect(resChoiceMatch.files.get('PLAN.md')).toContain('## Decisions\n\n### F1-02');
    }
  });
});

describe('updateHuman', () => {
  it('validates preconditions, checklist bounds, no-op updates, and incomplete closes', () => {
    const humanMd = [
      'Status: ready',
      'Type: human',
      '',
      '# F1-03 - Configure secret',
      '',
      '## Done when',
      '',
      '- [ ] Token created.',
      '- [ ] Secret stored.',
      '  - [ ] Optional nested note.',
      '',
    ].join('\n');

    const tasks: InboxGraphTask[] = [
      makeTask({ id: 'F1-01', status: 'ready', type: 'code' }),
      makeTask({ id: 'F1-02', status: 'draft', type: 'human' }),
      makeTask({ id: 'F1-03', status: 'ready', type: 'human' }),
      makeTask({ id: 'F1-04', status: 'ready', type: 'human', blocked_by: ['F1-01'] }),
    ];
    const texts = new Map<string, string>([
      ['phase-1/F1-01.md', 'Status: ready\nType: code\n\n# F1-01 - Code\n'],
      ['phase-1/F1-02.md', humanMd.replace('Status: ready', 'Status: draft')],
      ['phase-1/F1-03.md', humanMd],
      ['phase-1/F1-04.md', humanMd],
    ]);
    const plan = { name: 'demo', language: 'en', profile: 'full', tasks };

    expect(updateHuman(plan, texts, 'F1-01', { close: true }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.wrongType', args: ['F1-01', 'code', 'human'] },
    });
    expect(updateHuman(plan, texts, 'F1-02', { close: true }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.notActionableStatus', args: ['F1-02', 'draft'] },
    });
    expect(updateHuman(plan, texts, 'F1-04', { close: true }, FIXED_NOW)).toEqual({
      refusal: { key: 'task.stillWaiting', args: ['F1-04', ' F1-01'] },
    });
    expect(updateHuman(plan, texts, 'F1-03', { checks: [{ index: 99, checked: true }] }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.invalidChecklistIndex', args: ['99', 'F1-03'] },
    });
    expect(updateHuman(plan, texts, 'F1-03', { checks: [], close: false }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.noChanges', args: ['F1-03'] },
    });
    expect(updateHuman(plan, texts, 'F1-03', {}, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.noChanges', args: ['F1-03'] },
    });
    expect(updateHuman(plan, texts, 'F1-03', { note: '---' }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.invalidReason', args: [] },
    });
    expect(updateHuman(plan, texts, 'F1-03', { checks: [{ index: 0, checked: true }], close: true }, FIXED_NOW)).toEqual({
      refusal: { key: 'inbox.checklistIncomplete', args: ['F1-03', '1'] },
    });
  });

  it('updates partial checklist without closing, preserves outside boxes, and closes when all required items are checked', async () => {
    const planDir = '/ws/agent_plans/human-plan';
    const tree: Record<string, string | null> = {
      [`${planDir}/plan.json`]: JSON.stringify({
        contract: 1,
        name: 'human-plan',
        source: null,
        created: '2026-12-01T00:00Z',
        language: 'pt-BR',
        profile: 'full',
      }),
      [`${planDir}/phase-1/PHASE.md`]: '# Fase 1\n',
      [`${planDir}/phase-1/F1-01-setup.md`]: [
        'Status: ready',
        'Type: human',
        '',
        '# F1-01 - Configurar credencial',
        '',
        '## Notas',
        '',
        '- [ ] Caixa fora de Done when fica intacta.',
        '',
        '## Done when',
        '',
        '- [ ] Token gerado.',
        '* [ ] Segredo salvo no CI.',
        '  - [ ] Subitem indentado opcional.',
        '',
        '## Log',
        '',
        '- Next step: Waiting on owner: concluir checklist.',
        '',
      ].join('\n'),
    };

    const status1 = await readStatus(inMemory(tree), planDir);
    expect('error' in status1).toBe(false);
    if ('error' in status1) return;

    // Step 1: check item 0 only (partial progress) -> remains ready/owner, no log spam when note is omitted.
    const partial = updateHuman(
      { name: status1.name, language: status1.language, profile: status1.profile, tasks: status1.tasks },
      new Map([['phase-1/F1-01-setup.md', tree[`${planDir}/phase-1/F1-01-setup.md`]!]]),
      'F1-01',
      { checks: [{ index: 0, checked: true }] },
      FIXED_NOW,
    );
    expect('refusal' in partial).toBe(false);
    if ('refusal' in partial) return;

    expect(partial.closed).toBe(false);
    expect(partial.checkedCount).toBe(1);
    expect(partial.totalCount).toBe(3);
    expect(partial.finished).toBeNull();
    const afterPartial = partial.files.get('phase-1/F1-01-setup.md')!;
    expect(afterPartial).toContain('Status: ready\n');
    expect(afterPartial).toContain('- [x] Token gerado.');
    expect(afterPartial).toContain('* [ ] Segredo salvo no CI.');
    expect(afterPartial).toContain('- [ ] Caixa fora de Done when fica intacta.');
    tree[`${planDir}/phase-1/F1-01-setup.md`] = afterPartial;

    // Step 2: check item 1 while keeping close: false and adding a note -> stays open with log entry.
    const status2 = await readStatus(inMemory(tree), planDir);
    if ('error' in status2) return;
    const savedAllNoClose = updateHuman(
      { name: status2.name, language: status2.language, profile: status2.profile, tasks: status2.tasks },
      new Map([['phase-1/F1-01-setup.md', tree[`${planDir}/phase-1/F1-01-setup.md`]!]]),
      'F1-01',
      { checks: [{ index: 1, checked: true }], note: 'Validado no painel', close: false },
      FIXED_NOW,
    );
    expect('refusal' in savedAllNoClose).toBe(false);
    if ('refusal' in savedAllNoClose) return;
    expect(savedAllNoClose.closed).toBe(false);
    expect(savedAllNoClose.checkedCount).toBe(2);
    const afterNoClose = savedAllNoClose.files.get('phase-1/F1-01-setup.md')!;
    expect(afterNoClose).toContain('Status: ready\n');
    expect(afterNoClose).toContain('* [x] Segredo salvo no CI.');
    expect(afterNoClose).toContain('Progresso: Checklist atualizado (2/3). Evidência: Validado no painel');
    tree[`${planDir}/phase-1/F1-01-setup.md`] = afterNoClose;

    // Step 3: close with close: true (indented box remains unchecked and does not block close per contract).
    const status3 = await readStatus(inMemory(tree), planDir);
    if ('error' in status3) return;
    const closed = updateHuman(
      { name: status3.name, language: status3.language, profile: status3.profile, tasks: status3.tasks },
      new Map([['phase-1/F1-01-setup.md', tree[`${planDir}/phase-1/F1-01-setup.md`]!]]),
      'F1-01',
      { note: 'Conferido em produção', close: true },
      FIXED_NOW,
    );
    expect('refusal' in closed).toBe(false);
    if ('refusal' in closed) return;
    expect(closed.closed).toBe(true);
    expect(closed.finished).toBe('2026-12-03T04:15Z');
    const afterClose = closed.files.get('phase-1/F1-01-setup.md')!;
    expect(afterClose).toContain('Status: done\nFinished: 2026-12-03T04:15Z\n');
    expect(afterClose).toContain('- [ ] Caixa fora de Done when fica intacta.');
    expect(afterClose).toContain('Feito: Checklist do dono concluído (2/3). Evidência: Conferido em produção');
    expect(afterClose).toContain('- Next step: —');
    tree[`${planDir}/phase-1/F1-01-setup.md`] = afterClose;

    const status4 = await readStatus(inMemory(tree), planDir);
    expect('error' in status4).toBe(false);
    if (!('error' in status4)) {
      expect(status4.tasks[0]).toMatchObject({
        status: 'done',
        group: 'done',
        finished: '2026-12-03T04:15Z',
        next_step: '—',
      });
    }
  });
});
