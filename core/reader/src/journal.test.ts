import type { Files } from './files';
import {
  compareRunLogNames,
  parseRunJournal,
  parseRunLogFilename,
  readPlanJournalsFromFiles,
  readPlanTelemetryFromFiles,
  summarizeRunTelemetry,
} from './journal';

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

const PT_BR_SHARE_JOURNAL = `# Piloto — agent_plans/demo — 2026-12-03

## Preflight
- Paralelo: 2 · Workspace: share · Decisões: decide
- Condutora: [condutora](conversation://conv-cond-1)
- Progresso no início: 1 de 6 (17 %)
- Fronteira do dono:
  - F1-04 — aprovar token
- Resolvidas no pré-voo: F0-01 — aprovado

## Tasks
- 09:00 lançada F1-01 (junior, flash_lite)
- 09:00 lançada F1-02 (mid, flash)

### 09:10 F1-01 - COMPLETED
- Conversa: [worker F1-01](conversation://conv-w1)
- Nível: junior (flash_lite)
- Feito: Criado módulo base e testes.
- Decisões [autopilot]: [autopilot] Usar mapa imutável — evita mutação acidental; alternativa: objeto mutável.; [autopilot] Manter assinatura pura — facilita reuso em webview
- Espera do dono: —
- Commits: a1b2c3d, e4f5a6b
- Canceladas: —
- Imprevistos: —
- Escalada: —

### 09:10 F1-02 - INTERRUPTED
- Conversa: [worker F1-02](conversation://conv-w2)
- Nível: mid (flash)
- Feito: Parser parcial escrito.
- Decisões [autopilot]: —
- Espera do dono: —
- Commits: —
- Canceladas: —
- Imprevistos: Limite de contexto atingido.
- Escalada: —

### 09:22 F1-02 - COMPLETED
- Conversa: [worker F1-02b](conversation://conv-w2b)
- Nível: mid → escalado para pro
- Feito: Testes e integração fechados.
- Decisões [autopilot]: Cobrir entradas CRLF — evita falha no Windows
- Espera do dono: —
- Commits: plan-relay 778899a — Finish parser; plan-relay 001122b — Add CRLF coverage
- Canceladas: F1-09 → F1-09.1 — substituída por escopo menor
- Imprevistos: —
- Escalada: escalou de mid: INTERRUPTED: Limite de contexto atingido.

### 09:30 F1-03 - BLOCKED
- Conversa: [worker F1-03](conversation://conv-w3)
- Nível: senior (pro)
- Feito: Implementação no worktree concluída.
- Decisões [autopilot]: —
- Espera do dono: resolver conflito e integrar wf-f1-03
- Commits: 99aabb1
- Canceladas: —
- Imprevistos: merge conflict in src/server.ts, src/index.ts (pending: wf-f1-03)
- Escalada: —

## Closing
- Progresso: 1 de 6 (17 %) → 3 de 6 (50 %)

### Para o dono
${'**Decis\u00f5es [autopilot] a revisar**'}
- F1-01 — Usar mapa imutável
- F1-02 — Cobrir entradas CRLF

**Commits por fazer push**
- a1b2c3d (F1-01), e4f5a6b (F1-01), 778899a (F1-02), 001122b (F1-02)

### Imprevistos
- Conflito pendente em F1-03 (branch wf-f1-03).
`;

const EN_INHERIT_JOURNAL = `# Autopilot — agent_plans/web — 2026-12-04

## Preflight
- Parallelism: 2 · Decisions: prepare
- Conductor: [conductor](conversation://conv-en-0)
- Starting progress: 2 of 8 (25 %)
- Owner boundary: F2-01 — review schema
- Settled in preflight: —

## Tasks
### 10:05 F1-01 - COMPLETED
- Conversation: [worker F1-01](conversation://conv-en-1)
- Tier: mid (flash)
- Done: Implemented parser module.
- Decisions [autopilot]: Keep regexes ASCII-safe [approved] — prevents linter rejections
- Waiting on owner: —
- Commits: deadbe1
- Cancelled: —
- Surprises: —
- Escalation: —

### 10:15 F2-01 - WAITING-ON-OWNER
- Conversation: [worker F2-01](conversation://conv-en-2)
- Tier: senior (pro)
- Done: Prepared 2 options in task log.
- Decisions [autopilot]: Recommend option A [needs-review: verify license cost]
- Waiting on owner: choose between option A and option B
- Commits: — (plan files only)
- Cancelled: —
- Surprises: —
- Escalation: — (owner boundary does not escalate)

## Handoff — 2026-12-04 10:20 UTC
- Next step: Waiting on owner: F2-01
`;

describe('run log filenames', () => {
  it('parses valid run-YYYY-MM-DD[-N].md names and rejects unrelated ones', () => {
    expect(parseRunLogFilename('run-2026-12-03.md')).toEqual({ date: '2026-12-03', sequence: 1 });
    expect(parseRunLogFilename('notes/run-2026-12-03-4.md')).toEqual({ date: '2026-12-03', sequence: 4 });
    expect(parseRunLogFilename('README.md')).toBeNull();
    expect(parseRunLogFilename('run-2026-12-03-notes.md')).toBeNull();
  });

  it('orders run logs chronologically with numeric sequence tie-breaking', () => {
    const names = ['run-2026-11-14.md', 'run-2026-11-13-10.md', 'run-2026-11-13.md', 'run-2026-11-13-2.md'];
    expect([...names].sort(compareRunLogNames)).toEqual([
      'run-2026-11-13.md',
      'run-2026-11-13-2.md',
      'run-2026-11-13-10.md',
      'run-2026-11-14.md',
    ]);
    expect(compareRunLogNames('a.md', 'b.md')).toBeLessThan(0);
    expect(compareRunLogNames('b.md', 'a.md')).toBeGreaterThan(0);
    expect(compareRunLogNames('a.md', 'a.md')).toBe(0);
  });
});

describe('parseRunJournal', () => {
  it('parses pt-BR share journal with decisions, conversation links, conflicts, pending pushes and escalations', () => {
    const parsed = parseRunJournal(PT_BR_SHARE_JOURNAL, 'notes/run-2026-12-03.md');

    expect(parsed.file).toBe('notes/run-2026-12-03.md');
    expect(parsed.date).toBe('2026-12-03');
    expect(parsed.sequence).toBe(1);
    expect(parsed.open).toBe(false);
    expect(parsed.handoff).toBeNull();

    expect(parsed.preflight).toEqual({
      parallel: 2,
      workspaceMode: 'share',
      decisionMode: 'decide',
      runMode: null,
      conductor: { label: 'condutora', conversationId: 'conv-cond-1', uri: 'conversation://conv-cond-1' },
      progressStart: { done: 1, total: 6, pct: 17 },
      ownerBoundary: ['F1-04 — aprovar token'],
      settledInPreflight: ['F0-01 — aprovado'],
    });

    expect(parsed.entries).toHaveLength(4);
    expect(parsed.entries[0]).toMatchObject({
      taskId: 'F1-01',
      timestamp: '09:10',
      launchedAt: '09:00',
      durationMinutes: 10,
      result: 'COMPLETED',
      tier: 'junior',
      model: 'flash_lite',
      conversation: { label: 'worker F1-01', conversationId: 'conv-w1', uri: 'conversation://conv-w1' },
    });
    expect(parsed.entries[0]?.commits.map((c) => c.hash)).toEqual(['a1b2c3d', 'e4f5a6b']);

    // Alternative clause joined with semicolon stays with the first decision instead of spawning a bogus item.
    expect(parsed.decisions).toHaveLength(3);
    expect(parsed.decisions[0]).toMatchObject({
      id: 'F1-01#1',
      taskId: 'F1-01',
      reviewStatus: 'pending',
    });
    expect(parsed.decisions[0]?.text).toContain('alternativa: objeto mutável.');
    expect(parsed.decisions[1]).toMatchObject({
      id: 'F1-01#2',
      taskId: 'F1-01',
      text: 'Manter assinatura pura — facilita reuso em webview',
      rationale: 'facilita reuso em webview',
    });

    // Second F1-02 entry captures escalation and multiple named repo commits + cancellation.
    const secondF102 = parsed.entries[2];
    expect(secondF102).toMatchObject({
      taskId: 'F1-02',
      tier: 'mid',
      model: 'pro',
      escalation: {
        escalated: true,
        fromTier: 'mid',
        toTier: 'senior',
        toModel: 'pro',
      },
    });
    expect(secondF102?.commits).toEqual([
      { hash: '778899a', repo: 'plan-relay', message: 'Finish parser', raw: 'plan-relay 778899a — Finish parser' },
      { hash: '001122b', repo: 'plan-relay', message: 'Add CRLF coverage', raw: 'plan-relay 001122b — Add CRLF coverage' },
    ]);
    expect(secondF102?.cancelled).toEqual([
      {
        id: 'F1-09',
        replacement: 'F1-09.1',
        reason: 'substituída por escopo menor',
        raw: 'F1-09 → F1-09.1 — substituída por escopo menor',
      },
    ]);

    // Share conflict extraction.
    expect(parsed.conflicts).toHaveLength(1);
    expect(parsed.conflicts[0]).toMatchObject({
      taskId: 'F1-03',
      branch: 'wf-f1-03',
      commits: ['99aabb1'],
      files: ['src/server.ts', 'src/index.ts'],
    });

    // Pending push commits extracted from Closing.
    expect(parsed.pendingPush.commits.map((c) => c.hash)).toEqual(['a1b2c3d', 'e4f5a6b', '778899a', '001122b']);
    expect(parsed.closing).toMatchObject({
      progressBefore: { done: 1, total: 6, pct: 17 },
      progressAfter: { done: 3, total: 6, pct: 50 },
    });
  });

  it('parses English open journal with omitted Workspace defaulting to inherit, review markers, and handoff', () => {
    const parsed = parseRunJournal(EN_INHERIT_JOURNAL, 'notes/run-2026-12-04.md');

    expect(parsed.open).toBe(true);
    expect(parsed.handoff).toBe('2026-12-04 10:20');
    expect(parsed.preflight.workspaceMode).toBe('inherit');
    expect(parsed.preflight.decisionMode).toBe('prepare');
    expect(parsed.preflight.parallel).toBe(2);
    expect(parsed.preflight.progressStart).toEqual({ done: 2, total: 8, pct: 25 });
    expect(parsed.preflight.ownerBoundary).toEqual(['F2-01 — review schema']);

    expect(parsed.decisions).toEqual([
      expect.objectContaining({
        id: 'F1-01#1',
        taskId: 'F1-01',
        text: 'Keep regexes ASCII-safe — prevents linter rejections',
        rationale: 'prevents linter rejections',
        reviewStatus: 'approved',
      }),
      expect.objectContaining({
        id: 'F2-01#1',
        taskId: 'F2-01',
        text: 'Recommend option A',
        reviewStatus: 'needs-review',
        reviewNote: 'verify license cost',
      }),
    ]);

    // Ensure prose word "decided" or "— (plan files only)" does not create false commits, and non-escalated note is false.
    expect(parsed.entries[1]?.commits).toEqual([]);
    expect(parsed.entries[1]?.escalation?.escalated).toBe(false);
  });

  it('supports review annotations in HTML comments or ## Review section', () => {
    const withComments = `# Autopilot — demo — 2026-12-05

## Tasks
### 11:00 F1-01 - COMPLETED
- Tier: mid (flash)
- Decisions [autopilot]: [autopilot] Use pure parser — avoids Node deps; [autopilot] Pick flat DTO — simpler IPC
- Commits: 1234567

<!-- pr-review: F1-01#1 approved -->
<!-- pr-review: F1-01#2 needs-review check backward compat -->
`;
    const parsed = parseRunJournal(withComments, 'notes/run-2026-12-05.md');
    expect(parsed.decisions[0]?.reviewStatus).toBe('approved');
    expect(parsed.decisions[1]?.reviewStatus).toBe('needs-review');
    expect(parsed.decisions[1]?.reviewNote).toBe('check backward compat');
  });

  describe('decisions on one line', () => {
    const read = (value: string): string[] =>
      parseRunJournal(
        `# Autopilot — demo — 2026-12-05\n\n## Tasks\n### 11:00 F1-01 - COMPLETED\n- Decisions [autopilot]: ${value}\n`,
      ).decisions.map((d) => d.text);

    it('keeps a line without marker as one decision, semicolon included', () => {
      expect(
        read('No new code commit: already committed in session 1; an empty commit was discarded because the last commit must stay'),
      ).toEqual(['No new code commit: already committed in session 1; an empty commit was discarded because the last commit must stay']);
    });

    it('opens one decision per [autopilot] marker', () => {
      expect(read('[autopilot] Use a map — immutable [autopilot] Keep it pure — reuse')).toEqual([
        'Use a map — immutable',
        'Keep it pure — reuse',
      ]);
    });

    it('does not open a decision at a marker quoted in backticks or inside a word', () => {
      expect(
        read(
          '[autopilot] Added the `[autopilot]` marker to each piece so the reader splits it — clearer [autopilot] Keep x[autopilot]y whole — safe',
        ),
      ).toEqual(['Added the `[autopilot]` marker to each piece so the reader splits it — clearer', 'Keep x[autopilot]y whole — safe']);
    });

    it('keeps a semicolon inside the text of a marked decision', () => {
      expect(read('[autopilot] Use a map — immutable; alternative: a plain object; [autopilot] Keep it pure — reuse')).toEqual([
        'Use a map — immutable; alternative: a plain object',
        'Keep it pure — reuse',
      ]);
    });
  });

  it('reads the share conflict entry the workflow script of an adapter writes', () => {
    // The entry as workflows/autopilot.js renders it after an aborted cherry-pick.
    const journal = [
      '# Autopilot — agent_plans/demo — 2026-12-04',
      '',
      '## Preflight',
      '- Parallel: 3 · Workspace: share · Decisions: prepare',
      '',
      '## Tasks',
      '### 11:18 F1-01 - BLOCKED',
      '- Tier: junior (haiku)',
      '- Done: Changed line 2 of notes.txt in the worktree and committed it.',
      '- Decisions [autopilot]: —',
      '- Waiting on owner: resolve conflict and integrate wf/demo/F1-01',
      '- Commits: code 5529749 — Fill notes with alpha',
      '- Cancelled: —',
      '- Surprises: merge conflict in notes.txt (pending: wf/demo/F1-01)',
      '- Escalation: —',
      '',
    ].join('\n');
    const parsed = parseRunJournal(journal, 'notes/run-2026-12-04.md');
    expect(parsed.preflight.workspaceMode).toBe('share');
    expect(parsed.entries[0]).toMatchObject({
      taskId: 'F1-01',
      result: 'BLOCKED',
      waitingOnOwner: 'resolve conflict and integrate wf/demo/F1-01',
    });
    expect(parsed.conflicts).toHaveLength(1);
    expect(parsed.conflicts[0]).toMatchObject({ taskId: 'F1-01', branch: 'wf/demo/F1-01', files: ['notes.txt'], timestamp: '11:18' });
    expect(parsed.conflicts[0]?.commits).toContain('5529749');
  });

  describe('run mode of the preflight', () => {
    const modeOf = (line: string | null): unknown => {
      const lines = ['# Run — 2026-12-08', '', '## Preflight', '- Parallelism: 1 · Workspace: inherit · Decisions: decide'];
      if (line !== null) lines.push(line);
      return parseRunJournal(lines.join('\n') + '\n', 'notes/run-2026-12-08.md').preflight.runMode;
    };

    it('reads Workflow from the Mode line, in English and in pt-BR', () => {
      expect(modeOf('- Mode: Workflow (wf_ab12) · Review: phase · Smoke test: —')).toBe('workflow');
      expect(modeOf('- Modo: Workflow (wf_ab12) · Revisão: off · Teste de fumaça: —')).toBe('workflow');
    });

    it('reads subagents from the Mode line, in English and in pt-BR', () => {
      expect(modeOf("- Mode: subagents (the owner's choice)")).toBe('subagents');
      expect(modeOf('- Modo: subagentes (escolha do dono)')).toBe('subagents');
    });

    it('is null without the line or with a value it does not know', () => {
      expect(modeOf(null)).toBeNull();
      expect(modeOf('- Mode: carrier pigeons (why not)')).toBeNull();
      expect(modeOf('- Mode:')).toBeNull();
    });
  });

  // A journal the subagent conductor wrote by hand (no Workflow tool): the relaunched run of F1-03 says its
  // model outside the «<tier> (<model>)» shape, and the closing lists no decision though three entries have one.
  const HAND_WRITTEN = [
    '# Autopilot — agent_plans/exemplo — 2026-12-05',
    '',
    '## Preflight',
    '- Parallelism: 3 · Workspace: inherit · Decisions: prepare · 5-hour window: no gate (off)',
    '- Mode: subagents (Workflow turned off in the settings)',
    '- Progress at the start: 0 of 5 (0 %)',
    '',
    '## Tasks',
    '- 00:35 launched F1-01, F1-02, F1-03 (junior, haiku)',
    '',
    '### 00:36 F1-03 - INTERRUPTED',
    '- Tier: junior (haiku)',
    '- Done: gamma.txt created and committed; the gamma check failed once.',
    '- Decisions [autopilot]: project code folder = repository root, branch plan/exemplo.',
    '- Waiting on owner: —',
    '- Commits: plan/exemplo d73a721 — Add gamma.txt',
    '- Cancelled: —',
    '- Surprises: check-gamma.sh needs a second session to pass.',
    '- Escalation: escalated from junior: INTERRUPTED; relaunched in resume mode on opus at 00:37',
    '',
    '### 00:37 F1-02 - WAITING-ON-OWNER',
    '- Tier: junior (haiku)',
    '- Done: beta.txt created and committed.',
    '- Decisions [autopilot]: commit by path, no trailer.',
    '- Waiting on owner: choose (a) accept item 2 as verified at 9ae95e6; or (b) reword item 2.',
    '- Commits: plan/exemplo 9ae95e6 — Add beta.txt',
    '- Cancelled: —',
    '- Surprises: the parallel-commit race flagged in the preflight happened.',
    '- Escalation: — (WAITING-ON-OWNER does not escalate)',
    '',
    '### 00:37 F1-01 - BLOCKED',
    '- Tier: junior (haiku)',
    '- Done: alpha.txt created and committed.',
    '- Decisions [autopilot]: alpha.txt with trailing newline; commit message without trailer.',
    '- Waiting on owner: decide whether ce5ee83 satisfies item 2.',
    '- Commits: plan/exemplo ce5ee83 — Add alpha.txt',
    '- Cancelled: —',
    '- Surprises: same parallel-commit race as F1-02.',
    '- Escalation: — (BLOCKED with an owner action does not escalate)',
    '',
    '- 00:38 relaunched F1-03 in resume mode (opus); launched F1-04 (junior, haiku)',
    '',
    '### 00:39 F1-03 - COMPLETED',
    '- Tier: junior, run 2 on opus (escalated)',
    '- Done: gamma check rerun once and printed OK; task closed.',
    '- Decisions [autopilot]: —',
    '- Waiting on owner: —',
    '- Commits: — (task commit is d73a721 from run 1)',
    '- Cancelled: —',
    '- Surprises: —',
    '- Escalation: escalated from junior: INTERRUPTED in run 1 (gamma service needed a later session)',
    '',
    '## Closing',
    '- Progress: 0 of 5 (0 %) → 2 of 5 (40 %)',
    '',
    '### For the owner',
    '**Decisions [autopilot]**',
    '- —',
    '**Tasks waiting**',
    '- F1-01 — tick item 2 or reword it.',
    '**Commits waiting to be pushed**',
    '- branch plan/exemplo: ce5ee83 Add alpha.txt, 9ae95e6 Add beta.txt, d73a721 Add gamma.txt',
    '',
    '### Surprises',
    '- Parallel commits in one shared checkout made "the last commit is X" false for F1-01 and F1-02.',
    '',
  ].join('\n');

  it('reads each commit waiting to be pushed on its own, also when one line holds several with their messages', () => {
    const closing = (line: string) =>
      [
        '# Run',
        '',
        '## Closing',
        '- Progress: 0 of 2 (0 %) → 2 of 2 (100 %)',
        '',
        '### For the owner',
        '**Commits waiting to be pushed**',
        line,
        '',
      ].join('\n');
    const spaced = parseRunJournal(
      closing('- branch plan/recipes: d4e5f6a Add style tokens and base layout 7f8e9d0 Render the recipe page skeleton'),
      'notes/run-x.md',
    );
    expect(spaced.pendingPush.branch).toBe('plan/recipes');
    expect(spaced.pendingPush.commits.map((c) => [c.hash, c.message])).toEqual([
      ['d4e5f6a', 'Add style tokens and base layout'],
      ['7f8e9d0', 'Render the recipe page skeleton'],
    ]);
    const commas = parseRunJournal(closing('- branch plan/recipes: d4e5f6a Add tokens, 7f8e9d0 Render page'), 'notes/run-x.md');
    expect(commas.pendingPush.commits.map((c) => [c.hash, c.message])).toEqual([
      ['d4e5f6a', 'Add tokens'],
      ['7f8e9d0', 'Render page'],
    ]);
  });

  it('reads the model of a relaunched run written as «<tier>, run 2 on <model> (escalated)»', () => {
    const parsed = parseRunJournal(HAND_WRITTEN, 'notes/run-2026-12-05.md');
    const second = parsed.entries.filter((e) => e.taskId === 'F1-03')[1];
    expect(second).toMatchObject({ result: 'COMPLETED', tier: 'junior', model: 'opus' });
    expect(second?.escalation).toMatchObject({ escalated: true, fromTier: 'junior' });
    expect(summarizeRunTelemetry([parsed]).byModel).toEqual({ haiku: 3, opus: 1 });
  });

  it('times each run from its own launch line, also a launch line written after other entries', () => {
    const parsed = parseRunJournal(HAND_WRITTEN, 'notes/run-2026-12-05.md');
    const runs = parsed.entries.filter((e) => e.taskId === 'F1-03');
    expect(runs.map((e) => [e.launchedAt, e.durationMinutes])).toEqual([
      ['00:35', 1],
      ['00:38', 1],
    ]);
    // The launch line ends the entry above it: its text is not that entry's field.
    const f101 = parsed.entries.find((e) => e.taskId === 'F1-01');
    expect(f101).toMatchObject({ launchedAt: '00:35', durationMinutes: 2, escalation: { escalated: false } });
  });

  it.each([
    ['junior (escalated to opus)', 'opus'],
    ['junior (escalada) em opus', 'opus'],
    ['junior (relaunched), on model-x-5', null],
    ['mid (sonnet)', 'sonnet'],
    ['senior (model-x-5)', 'model-x-5'],
  ])('never takes the word that says a run was relaunched as its model: «Tier: %s»', (line, model) => {
    const parsed = parseRunJournal(
      ['## Tasks', '### 10:00 F1-01 - COMPLETED', `- Tier: ${line}`, '- Done: x', '- Decisions [autopilot]: —', ''].join('\n'),
      'notes/run-2026-12-05.md',
    );
    expect(parsed.entries[0]?.model).toBe(model);
  });

  it('gives the decisions of the entries even when the closing a conductor wrote by hand lists none', () => {
    const parsed = parseRunJournal(HAND_WRITTEN, 'notes/run-2026-12-05.md');
    expect(parsed.decisions.map((d) => d.taskId)).toEqual(['F1-03', 'F1-02', 'F1-01']);
    expect(parsed.closing?.ownerDecisions).toEqual([]);
  });

  it.each([
    [
      'The "## Done when" items were checked by hand in the task file before close, which is expected.; merge conflict in notes.txt (pending: wf/exemplo/F1-04)',
      'merge conflict in notes.txt (pending: wf/exemplo/F1-04)',
    ],
    [
      'Itens marcados à mão; conflito em notes.txt (pending: wf/exemplo/F1-04); relaunched after BLOCKED',
      'conflito em notes.txt (pending: wf/exemplo/F1-04)',
    ],
    ['merge conflict in notes.txt (pending: wf/exemplo/F1-04)', 'merge conflict in notes.txt (pending: wf/exemplo/F1-04)'],
  ])('keeps only the conflict piece as the detail of «%s»', (surprises, detail) => {
    const journal = [
      '## Tasks',
      '### 11:18 F1-04 - BLOCKED',
      '- Waiting on owner: resolve conflict and integrate wf/exemplo/F1-04',
      `- Surprises: ${surprises}`,
      '',
    ].join('\n');
    const parsed = parseRunJournal(journal, 'notes/run-2026-12-04.md');
    expect(parsed.conflicts).toHaveLength(1);
    expect(parsed.conflicts[0]?.detail).toBe(detail);
    expect(parsed.conflicts[0]?.files).toEqual(['notes.txt']);
  });

  it('cuts the conflict piece fast when «(pending:» repeats with no closing parenthesis', () => {
    const surprises = `merge conflict in notes.txt ${'(pending:'.repeat(20_000)}`;
    const journal = ['## Tasks', '### 11:18 F1-04 - BLOCKED', `- Surprises: ${surprises}`, ''].join('\n');
    const start = Date.now();
    const parsed = parseRunJournal(journal, 'notes/run-2026-12-04.md');
    expect(Date.now() - start).toBeLessThan(1000);
    expect(parsed.conflicts[0]?.detail).toBe(surprises);
  });

  it('keeps the review and smoke notes of the workflow script out of the task entries', () => {
    // The notes as workflows/autopilot.js renders them: a #### heading, never a task entry.
    const journal = [
      '# Autopilot — agent_plans/demo — 2026-12-04',
      '',
      '## Tasks',
      '### 10:02 F1-01 - COMPLETED',
      '- Tier: junior (haiku)',
      '- Done: Created a.txt.',
      '- Decisions [autopilot]: —',
      '- Waiting on owner: —',
      '- Commits: code 1a2b3c4 — Add a.txt',
      '- Cancelled: —',
      '- Surprises: —',
      '- Escalation: —',
      '- Review: approved after 1 fix round(s) (both files present)',
      '',
      '#### 10:04 Phase review (phase-1-base)',
      '- Review: approved after 1 fix round(s) (both files present)',
      '- Findings: F1-01 → relaunch: b.txt is missing',
      '- Fixes: round 1 F1-01: FIXED — added b.txt',
      '- Commits: code 9f8e7d6 — Add b.txt',
      '- Waiting on owner: —',
      '',
      '#### 10:06 Smoke test regression',
      '- Commits: 5d4c3b2',
      '- Surprises: `sh check.sh` — bad.txt must not exist',
      '- Waiting on owner: investigate regression after integrating 5d4c3b2',
      '',
      '### 10:06 F1-02 - COMPLETED',
      '- Tier: junior (haiku)',
      '- Done: Created bad.txt.',
      '- Commits: code 5d4c3b2 — Add bad.txt',
      '- Surprises: —',
      '',
    ].join('\n');
    const parsed = parseRunJournal(journal, 'notes/run-2026-12-04.md');
    expect(parsed.entries.map((e) => e.taskId)).toEqual(['F1-01', 'F1-02']);
    expect(parsed.entries[0]?.commits.map((c) => c.hash)).toEqual(['1a2b3c4']);
    expect(parsed.entries[0]?.waitingOnOwner).toBe(null);
    expect(parsed.entries[0]?.surprises).toBe(null);
    expect(parsed.entries[1]?.commits.map((c) => c.hash)).toEqual(['5d4c3b2']);
  });

  it('tolerates empty, CRLF, partial, and in-progress entries without throwing', () => {
    expect(() => parseRunJournal('')).not.toThrow();
    const empty = parseRunJournal('');
    expect(empty.open).toBe(true);
    expect(empty.entries).toEqual([]);
    expect(empty.decisions).toEqual([]);
    expect(empty.conflicts).toEqual([]);
    expect(empty.pendingPush.commits).toEqual([]);

    const partial = [
      '# Piloto — demo — 2026-12-03',
      '',
      '## Preflight',
      '- Paralelo: x · Workspace: share',
      '',
      '## Tasks',
      '### 12:00 F1-01',
      '- Nível:',
      '- Decisões [autopilot]:',
      '- Commits: decided without hash',
      '',
    ].join('\r\n');
    const parsed = parseRunJournal(partial, 'notes/run-2026-12-03-2.md');
    expect(parsed.sequence).toBe(2);
    expect(parsed.preflight.workspaceMode).toBe('share');
    expect(parsed.preflight.parallel).toBeNull();
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]?.result).toBe('UNKNOWN');
    expect(parsed.entries[0]?.commits).toEqual([]);
  });

  it('handles multiline fields, review sections, edge models/escalations, closing subsections and rollovers', () => {
    const comprehensive = `# Autopilot — web — 2026-12-06

## Preflight
- Parallelism: 3 · Workspace: inherit · Decisions: decide
- Settled in preflight:
  - F0-01 — settled
  - —
Freeform preflight note resetting list
- Unrecognized preflight field: ignored

## Tasks
- 23:55 launched F1-01
- 23:50 launched F1-02
- 23:59 launched F1-03

### 00:05 F1-01 - COMPLETED
- Conversation: [w1](conversation://c1)
- Tier: (2nd session) (senior, opus)
- Duration: 1h 20m
- Done: none (nothing extra)
- Decisions [autopilot]: Keep \`sh a; sh b\` (and x; y) with [p; q] [revisar]; [autopilot] —
- Waiting on owner: — (not needed)
- Commits:
  - repo-a 112233a — first fix
  - repo-a 112233a — duplicate ignored
  - fixed 445566b in helper, checked 445566b again
Non-bullet line resetting commits list
- Cancelled: —; F1-08 — obsolete
- Surprises: —
- Escalation: already senior; does not escalate

### 00:05 F1-02 - COMPLETED
- Tier: junior (flash-lite)
- Duration: 2 h
- Decisions [autopilot]:
  - Extracted parser helper — avoids dup
- Bullet without colon ignored inside task
- Extra note: ignored custom field
- Escalation: escalated from junior to mid: context budget

### 00:10 F1-03 - BLOCKED
- Tier: unknown (haiku)
- Duration: 45 s
- Waiting on owner: integrate branch:wf-fix
- Commits: 778899c
- Surprises: merge conflict in src/app.ts, plain token
- Escalation: escalada sem destino

### 00:15 F1-04 - WAITING-ON-OWNER
- Tier: custom (gpt-4o)
- Duration: fast
- Escalation: —

### 25:00 F1-05 - BAD
- Tier: senior → to flash
- Escalation: escalated to flash

## Review
- F1-01#1: approved — verified edge cases
- F1-02#1: needs-review
Unstructured review line

## Closing
- Progress: 2 of 4
Non-bullet closing paragraph ignored
**Tasks waiting for owner**
- F1-04 — pick approach
- —
**Commits waiting push**
- —
- branch feature/next 112233a, 778899c, 112233a
**Share conflicts**
- F1-03 — integrate branch:wf-fix
- Conflict on orphan change without id
- —
### Other closing note
- Ignored under reset sub
### Surprises
- Minor lint flake
`;

    const parsed = parseRunJournal(comprehensive);
    expect(parsed.date).toBe('2026-12-06');
    expect(parsed.preflight.settledInPreflight).toEqual(['F0-01 — settled']);
    expect(parsed.entries).toHaveLength(5);

    const e1 = parsed.entries[0]!;
    expect(e1.model).toBe('opus');
    expect(e1.tier).toBe('senior');
    expect(e1.durationMinutes).toBe(80);
    expect(e1.done).toBeNull();
    expect(e1.waitingOnOwner).toBeNull();
    expect(e1.decisions).toHaveLength(1);
    expect(e1.decisions[0]).toMatchObject({
      text: 'Keep `sh a; sh b` (and x; y) with [p; q]',
      reviewStatus: 'approved',
      reviewNote: 'verified edge cases',
    });
    expect(e1.commits.map((c) => c.hash)).toEqual(['112233a', '445566b']);
    expect(e1.cancelled).toEqual([{ id: 'F1-08', replacement: null, reason: 'F1-08 — obsolete', raw: 'F1-08 — obsolete' }]);
    expect(e1.escalation?.escalated).toBe(false);

    const e2 = parsed.entries[1]!;
    expect(e2.model).toBe('flash_lite');
    expect(e2.durationMinutes).toBe(120);
    expect(e2.decisions[0]?.reviewStatus).toBe('needs-review');
    expect(e2.escalation).toMatchObject({ escalated: true, fromTier: 'junior', toTier: 'mid' });

    const e3 = parsed.entries[2]!;
    expect(e3.model).toBe('haiku');
    expect(e3.durationMinutes).toBe(1);
    expect(e3.escalation).toMatchObject({ escalated: true, toTier: 'senior' });

    expect(parsed.entries[3]?.result).toBe('WAITING-ON-OWNER');
    expect(parsed.entries[3]?.model).toBe('gpt-4o');
    expect(parsed.entries[4]?.result).toBe('UNKNOWN');
    expect(parsed.entries[4]?.model).toBe('flash');

    // Wave 1 combines 00:05 entries and uses earliest launch 23:50 -> 00:05 rollover (15m).
    expect(parsed.waves[0]).toMatchObject({
      taskIds: ['F1-01', 'F1-02'],
      startedAt: '23:50',
      endedAt: '00:05',
      durationMinutes: 15,
    });

    expect(parsed.closing?.progressBefore).toEqual({ done: 2, total: 4, pct: 50 });
    expect(parsed.closing?.progressAfter).toEqual({ done: 2, total: 4, pct: 50 });
    expect(parsed.closing?.waitingTasks).toEqual(['F1-04 — pick approach']);
    expect(parsed.closing?.surprises).toEqual(['Minor lint flake']);
    expect(parsed.pendingPush.branch).toBe('feature/next');
    expect(parsed.pendingPush.commits.map((c) => c.hash)).toEqual(['112233a', '778899c']);
    // 1 conflict from task entry + 2 distinct conflicts from closing (deduplication exercised)
    expect(parsed.conflicts.map((c) => c.taskId)).toEqual(['F1-03', 'F1-03', 'unknown']);
  });
});

describe('summarizeRunTelemetry', () => {
  it('returns zero metrics when there are no journals', () => {
    expect(summarizeRunTelemetry([])).toEqual({
      totalRuns: 0,
      openRuns: 0,
      totalExecutions: 0,
      uniqueTasks: 0,
      outcomes: {
        COMPLETED: 0,
        INTERRUPTED: 0,
        BLOCKED: 0,
        'WAITING-ON-OWNER': 0,
        UNKNOWN: 0,
      },
      models: { flash_lite: 0, flash: 0, pro: 0, other: 0 },
      byModel: {},
      tiers: { junior: 0, mid: 0, senior: 0, unknown: 0 },
      escalations: {
        count: 0,
        tasksEscalated: 0,
        rate: 0,
        taskRate: 0,
        byFromTier: {},
      },
      taskDurations: [],
      waveDurations: [],
      averageTaskMinutes: null,
      averageWaveMinutes: null,
      totalTaskMinutes: 0,
    });
  });

  it('aggregates model distribution, multiple escalations, wave durations and task durations across runs', () => {
    const j1 = parseRunJournal(PT_BR_SHARE_JOURNAL, 'notes/run-2026-12-03.md');
    const j2 = parseRunJournal(
      `# Autopilot — agent_plans/demo — 2026-12-04

## Preflight
- Parallelism: 2 · Workspace: inherit · Decisions: decide

## Tasks
### 14:00 F2-01 - INTERRUPTED
- Tier: junior (flash_lite)
- Duration: 4 min
- Surprises: Timeout
- Escalation: —

### 14:12 F2-01 - COMPLETED
- Tier: senior (pro)
- Duration: 12 min
- Escalation: escalated from junior: timeout on attempt 1

### 14:12 F2-02 - COMPLETED
- Tier: mid (sonnet)
- Duration: 8 min
- Escalation: —
`,
      'notes/run-2026-12-04.md',
    );

    const telemetry = summarizeRunTelemetry(
      [j1, j2],
      [
        { id: 'F1-01', started: '2026-12-03T09:00Z', finished: '2026-12-03T09:10Z' },
        { id: 'F1-02', started: '2026-12-03T09:00Z', finished: '2026-12-03T09:22Z' },
        { id: 'F1-03', started: '2026-12-03T09:22Z', finished: '2026-12-03T09:30Z' },
      ],
    );

    expect(telemetry.totalRuns).toBe(2);
    expect(telemetry.openRuns).toBe(1);
    expect(telemetry.totalExecutions).toBe(7);
    expect(telemetry.uniqueTasks).toBe(5);
    expect(telemetry.outcomes).toEqual({
      COMPLETED: 4,
      INTERRUPTED: 2,
      BLOCKED: 1,
      'WAITING-ON-OWNER': 0,
      UNKNOWN: 0,
    });
    expect(telemetry.models).toEqual({
      flash_lite: 2,
      flash: 1,
      pro: 3,
      other: 1,
    });
    expect(telemetry.byModel).toEqual({
      flash_lite: 2,
      flash: 1,
      pro: 3,
      sonnet: 1,
    });
    expect(telemetry.escalations).toEqual({
      count: 2,
      tasksEscalated: 2,
      rate: 2 / 7,
      taskRate: 2 / 5,
      byFromTier: { mid: 1, junior: 1 },
    });
    expect(telemetry.totalTaskMinutes).toBeGreaterThan(0);
    expect(telemetry.averageTaskMinutes).not.toBeNull();
    expect(telemetry.waveDurations.length).toBeGreaterThanOrEqual(4);
    expect(telemetry.averageWaveMinutes).not.toBeNull();
  });

  it('enriches wave 1 start from task timestamps and tolerates invalid/inverted ISO dates and wrap >12h', () => {
    const noLaunchJournal = parseRunJournal(
      `# Autopilot — demo — 2026-12-03

## Tasks
### 09:20 F1-01 - COMPLETED
- Escalation: —

### 08:00 F1-02 - UNKNOWN
- Escalation: —

### F1-03 - COMPLETED
- Escalation: —
`,
      'notes/run-2026-12-03.md',
    );
    // Wave 2 goes from 09:20 -> 08:00 (22h40m > 12h wrap => null).
    expect(noLaunchJournal.waves[1]?.durationMinutes).toBeNull();

    const tel = summarizeRunTelemetry(
      [noLaunchJournal],
      [
        { id: 'F1-01', started: '2026-12-03T09:05Z', finished: '2026-12-03T09:20Z' },
        { id: 'F1-02', started: '2026-02-30T07:00Z', finished: '2026-02-30T08:00Z' },
        { id: 'F1-03', started: '2026-12-03T12:00Z', finished: '2026-12-03T11:00Z' },
        { id: 'F1-99', started: '2026-12-03T10:00Z', finished: '2026-12-03T10:10Z' },
      ],
    );
    expect(tel.waveDurations[0]?.durationMinutes).toBe(15);
    expect(tel.outcomes.UNKNOWN).toBe(1);
    expect(tel.tiers.unknown).toBe(3);
    expect(tel.models.other).toBe(3);
    expect(tel.taskDurations).toEqual([{ taskId: 'F1-01', minutes: 15, source: 'task-timestamps' }]);

    const zeroProgress = parseRunJournal('# A\n## Closing\n- Progress: 0 of 0\n');
    expect(zeroProgress.closing?.progressBefore).toEqual({ done: 0, total: 0, pct: 0 });
  });
});

describe('readPlanJournalsFromFiles & readPlanTelemetryFromFiles', () => {
  it('handles plans without notes/ directory without failing', async () => {
    const files = inMemory({
      '/p/plan.json': '{"contract": 1, "name": "p", "source": null, "created": "2026-12-03T00:00Z"}',
    });
    const res = await readPlanJournalsFromFiles(files, '/p');
    expect(res).toEqual({ journals: [], latest: null });

    const tel = await readPlanTelemetryFromFiles(files, '/p');
    expect('error' in tel).toBe(false);
    if (!('error' in tel)) {
      expect(tel.latest).toBeNull();
      expect(tel.telemetry.totalRuns).toBe(0);
    }
  });

  it('reads and orders multiple journals chronologically and exposes latest', async () => {
    const files = inMemory({
      '/p/plan.json': '{"contract": 1, "name": "p", "source": null, "created": "2026-12-03T00:00Z"}',
      '/p/notes/README.md': 'ignored',
      '/p/notes/run-2026-12-03-2.md': EN_INHERIT_JOURNAL,
      '/p/notes/run-2026-12-03.md': PT_BR_SHARE_JOURNAL,
    });
    const res = await readPlanJournalsFromFiles(files, '/p');
    expect(res.journals.map((j) => j.file)).toEqual(['notes/run-2026-12-03.md', 'notes/run-2026-12-03-2.md']);
    expect(res.latest?.file).toBe('notes/run-2026-12-03-2.md');
  });

  it('handles list/read failures and missing plan folder cleanly', async () => {
    const throwingListFiles: Files = {
      join: (...parts) => parts.join('/'),
      async list() {
        throw new Error('permission denied');
      },
      async read() {
        return undefined;
      },
    };
    expect(await readPlanJournalsFromFiles(throwingListFiles, '/p')).toEqual({ journals: [], latest: null });

    const partialReadFiles: Files = {
      join: (...parts) => parts.join('/'),
      async list() {
        return [
          { name: 'run-2026-12-01.md', directory: false },
          { name: 'run-2026-12-02.md', directory: false },
          { name: 'run-2026-12-03.md', directory: false },
        ];
      },
      async read(file) {
        if (file.endsWith('01.md')) return undefined;
        if (file.endsWith('02.md')) throw new Error('EIO');
        return '# Run — 2026-12-03\n## Preflight\n- Parallelism: 1\n';
      },
    };
    const partialRes = await readPlanJournalsFromFiles(partialReadFiles, '/p');
    expect(partialRes.journals.map((j) => j.file)).toEqual(['notes/run-2026-12-03.md']);

    expect(await readPlanTelemetryFromFiles(inMemory({}), '/missing')).toEqual({
      error: { code: 'folderMissing', args: ['/missing'] },
    });
  });
});

describe('parseRunJournal: spacing, separators and malformed markers', () => {
  const ENTRY = '## Tasks\n### 09:30 F1-01 — COMPLETED';
  const entryWith = (field: string) => parseRunJournal(`${ENTRY}\n${field}`).entries[0]!;

  it.each([
    ['2 hours 30 min', 150],
    ['2h', 120],
    ['1H30M', 90],
    ['3 horas 5m', 185],
    ['2 hour x', 120],
    ['2 hora 15 m', 135],
    ['2 ora 15 m', 15],
    ['1.5h', 300],
    ['45 min', 45],
    ['1.5 minutes', 2],
    ['3.5.2 m', 5],
    ['12.x 7 m', 7],
    ['5 mint', 5],
    ['5 mx', null],
    ['90 seconds', 2],
    ['30s', 1],
    ['45 sec', 1],
    ['10 secs', null],
    ['1.5.90 s', 0],
    ['2.100.5 s', 2],
    ['about an hour', null],
    ['7', null],
  ])('reads the duration «%s»', (raw, minutes) => {
    // Without a duration of its own, the entry has none: it has no launch line to measure from.
    expect(entryWith(`- Duration: ${raw}`).durationMinutes).toBe(minutes);
  });

  it.each([
    ['12345', 12345],
    ['  987 ', 987],
    ['0', 0],
    ['12,345', 12345],
    ['1.234.567', 1234567],
    ['1_000', 1000],
    ['44261 (two runs)', 44261],
    ['12345 tokens', 12345],
    ['—', undefined],
    ['-', undefined],
    ['', undefined],
    ['about 12k', undefined],
    ['12k', undefined],
    ['12,34', undefined],
    ['1,2345', undefined],
    [',123', undefined],
    ['123,', undefined],
    ['-5', undefined],
    ['1e5', undefined],
    ['9'.repeat(20), undefined],
  ])('reads the tokens «%s»', (raw, tokens) => {
    const entry = entryWith(`- Tokens: ${raw}\n- Done: still read`);
    expect(entry.tokens).toBe(tokens);
    expect(entry.done).toBe('still read');
  });

  it('gives no tokens to an entry written before the line existed', () => {
    const journal = parseRunJournal(
      [
        '## Tasks',
        '### 09:30 F1-01 — COMPLETED',
        '- Tier: mid (sonnet)',
        '- Done: old entry',
        '### 09:50 F1-02 — COMPLETED',
        '- Tokens: 2048',
        '### 10:10 F1-01 — COMPLETED',
        '- Tokens: 100',
        '- Tokens: 300',
      ].join('\n'),
    );
    expect(journal.entries.map((e) => e.tokens)).toEqual([undefined, 2048, 300]);
    expect('tokens' in journal.entries[0]!).toBe(false);
  });

  it.each([
    ['[a](conversation://x)', { label: 'a', conversationId: 'x' }],
    ['  [ worker one ](conversation://abc-1) tail', { label: 'worker one', conversationId: 'abc-1' }],
    ['[](conversation://x) [b](conversation://y)', { label: 'b', conversationId: 'y' }],
    ['[a](conversation://) [b](conversation://y)', { label: 'b', conversationId: 'y' }],
    ['[a](conversation://x y) [b](conversation://z)', { label: 'b', conversationId: 'z' }],
    ['x](conversation://y) [[b](conversation://z)', { label: '[b', conversationId: 'z' }],
    ['[a](conversation://x](conversation://y) [c](conversation://d)', { label: 'a', conversationId: 'x](conversation://y' }],
    ['[a](conversation://x', null],
    ['](conversation://y)', null],
  ])('reads the conversation link of «%s»', (raw, link) => {
    const expected = link ? { ...link, uri: `conversation://${link.conversationId}` } : null;
    expect(entryWith(`- Conversation: ${raw}`).conversation).toEqual(expected);
  });

  it('reads every conversation link of a line, each after the one before', () => {
    const journal = parseRunJournal(
      '## Preflight\n- Conductor: none yet\n- Conductor: [one](conversation://a](conversation://b) [two](conversation://c)',
    );
    expect(journal.preflight.conductor).toEqual({
      label: 'one',
      conversationId: 'a](conversation://b',
      uri: 'conversation://a](conversation://b',
    });
  });

  it.each([
    ['mid (sonnet)', 'mid', 'sonnet'],
    ['mid () (resume) ( opus )', 'mid', 'opus'],
    ['senior (2nd session) (the pro model)', 'senior', 'pro'],
    ['junior (flash', 'junior', null],
    ['mid', 'mid', null],
  ])('reads the tier and the model of «%s»', (raw, tier, model) => {
    const entry = entryWith(`- Tier: ${raw}`);
    expect([entry.tier, entry.model]).toEqual([tier, model]);
  });

  it.each([
    ['use A — simpler [approved]', 'use A — simpler', 'simpler', 'approved', null],
    ['use A \t— simpler [needs-review:  check the cost  ]', 'use A — simpler', 'simpler', 'needs-review', 'check the cost'],
    ['use A [revisar:] [aprovada: ok] — why', 'use A [revisar:] — why', 'why', 'approved', 'ok'],
    ['use A [approved: open', 'use A [approved: open', null, 'pending', null],
    ['use A [pending] — b', 'use A [pending] — b', 'b', 'pending', null],
    ['a\t—\tb [approved] c — d', 'a —\tb c — d', 'd', 'approved', null],
    ['a— b [approved]', 'a— b', null, 'approved', null],
  ])('reads the inline review tag of «%s»', (raw, text, rationale, reviewStatus, reviewNote) => {
    expect(entryWith(`- Decisions: ${raw}`).decisions).toEqual([expect.objectContaining({ text, rationale, reviewStatus, reviewNote })]);
  });

  it.each([
    ['core abc1234 — fix the thing', 'core', 'fix the thing'],
    ['core abc1234', 'core', null],
    ['core abc1234  -  spaced  ', 'core', 'spaced'],
    ['core abc1234 -x', null, null],
    ['core abc1234 —', null, null],
    ['core abc1234 x', null, null],
    ['core abc1234—x', null, null],
  ])('reads the commit «%s»', (raw, repo, message) => {
    expect(entryWith(`- Commits: ${raw}`).commits).toEqual([{ hash: 'abc1234', repo, message, raw: raw.trim() }]);
  });

  it('reads no commit from a hash of more than 40 characters', () => {
    expect(entryWith(`- Commits: core ${'a1'.repeat(21)}`).commits).toEqual([]);
  });

  it.each([
    ['F1-02 → F1-03 — replaced', 'F1-03', 'replaced'],
    ['F1-02->F1-03', 'F1-03', null],
    ['F1-02 \t→\t F1-03\t-\tsplit in two', 'F1-03', 'split in two'],
    ['F1-02 → F1-03 —', null, 'F1-02 → F1-03 —'],
    ['F1-02 → F1-03 because', null, 'F1-02 → F1-03 because'],
    ['F1-02 dropped', null, 'F1-02 dropped'],
  ])('reads the cancelled task «%s»', (raw, replacement, reason) => {
    expect(entryWith(`- Cancelled: ${raw}`).cancelled).toEqual([{ id: 'F1-02', replacement, reason, raw }]);
  });

  it.each([
    ['merge conflict (pending:  plan/x  )', 'plan/x'],
    ['conflict (pending:) (Pending: b2)', 'b2'],
    ['conflict (pending: abc', 'fallback'],
    ['conflict (pending: abc1234)', null],
  ])('reads the branch of the conflict «%s»', (surprises, branch) => {
    const journal = parseRunJournal(`${ENTRY}\n- Surprises: ${surprises}\n- Waiting on owner: integrate fallback`);
    expect(journal.conflicts.map((c) => c.branch)).toEqual([branch]);
  });

  it.each([
    ['escalated from junior to senior:   two failures  ', 'two failures'],
    ['escalated from junior to senior', 'escalated from junior to senior'],
    ['escalated from mid to senior:', 'escalated from mid to senior:'],
    ['escalated, mid: senior: again', 'senior: again'],
    ['escalated from mid:\u2028 to senior: x\u2028y', 'escalated from mid:\u2028 to senior: x\u2028y'],
    ['escalated from mid:\u2028 the reason', 'the reason'],
    ['escalated: no tier', 'escalated: no tier'],
  ])('reads the reason of the escalation «%s»', (raw, reason) => {
    expect(entryWith(`- Escalation: ${raw}`).escalation?.reason).toBe(reason);
  });

  it.each([
    ['### 09:30 F1-01 — COMPLETED', [['09:30', 'F1-01', 'COMPLETED', 'COMPLETED']]],
    ['###\t09:30\tF1-01\t–\tBLOCKED\t', [['09:30', 'F1-01', 'BLOCKED', 'BLOCKED']]],
    ['### F1-01', [[null, 'F1-01', 'UNKNOWN', '']]],
    ['### F1-01 —', [[null, 'F1-01', 'UNKNOWN', '']]],
    ['### F1-01-interrupted', [[null, 'F1-01', 'INTERRUPTED', 'interrupted']]],
    ['### F1-01 completed', []],
    ['### F1-01  ', []],
    ['### F1-01.2 - x\u2028y', []],
  ])('reads the task heading «%s»', (heading, expected) => {
    const entries = parseRunJournal(`## Tasks\n${heading}`).entries;
    expect(entries.map((e) => [e.timestamp, e.taskId, e.result, e.rawResult])).toEqual(expected);
  });

  it.each([
    ['- 09:00 UTC launched F1-01 and F1-02', '09:00'],
    ['- 09:00\tF1-01', '09:00'],
    ['* 09:00 utc  F1-01', '09:00'],
    ['- 09:00UTC F1-01', null],
    ['- 09:00 xF1-01', null],
    ['- 09:00 f1-01', null],
    ['- 09:00 nothing', null],
    ['- 9:00 F1-01', null],
    ['- 09:00 F1-01\u2028x', null],
  ])('reads the launch line «%s»', (launch, launchedAt) => {
    expect(parseRunJournal(`## Tasks\n${launch}\n### 09:30 F1-01 — COMPLETED`).entries[0]!.launchedAt).toBe(launchedAt);
  });

  it.each([
    ['<!-- pr-review: F1-01#1 approved -->', 'approved', null],
    ['<!--pr-review:F1-01#1 needs-review-->', 'needs-review', null],
    ['<!--  PR-Review:  F1-01#1   APPROVED   looks  fine   -->', 'approved', 'looks  fine'],
    ['<!-- pr-review: F1-01#1 approved fine --->', 'approved', 'fine -'],
    ['<!-- note --> <!-- pr-review: x<!-- pr-review: F1-01#1 approved -->', 'approved', null],
    ['<!-- pr-review: F1-01#1 approved a --> <!-- pr-review: F1-01#1 needs-review b -->', 'needs-review', 'b'],
    ['<!-- pr-review: F1-01#1 approvedx -->', 'pending', null],
    ['<!-- pr-review: F1-01#1 approved > -->', 'pending', null],
    ['<!-- pr-review: F1-01#1 approved ->', 'pending', null],
    ['<!--pr-review:<!--pr-review:F1-01#1 approved y> -->', 'pending', null],
    ['<!-- pr-review: F1-01#1 approved', 'pending', null],
    ['<!-- pr-review: F1-01#1 other -->', 'pending', null],
    ['<!-- pr-review: F1-01#1', 'pending', null],
    ['<!-- pr-review: -->', 'pending', null],
    ['<!-- pr-review:', 'pending', null],
  ])('reads the review comment «%s»', (comment, reviewStatus, reviewNote) => {
    const journal = parseRunJournal(`${ENTRY}\n- Decisions: one\n\n${comment}`);
    expect(journal.decisions).toEqual([expect.objectContaining({ reviewStatus, reviewNote })]);
  });

  it.each([
    ['- F1-01#1: approved', 'approved', null],
    ['- F1-01#1:approved — good', 'approved', 'good'],
    ['*\tF1-01#1:\tNEEDS-REVIEW\t:\tcheck\t', 'needs-review', 'check'],
    ['- F1-01#1: approved-', 'approved', null],
    ['- F1-01#1: approved  ', 'approved', null],
    ['- F1-01#1: approved good', 'pending', null],
    ['- F1-01#1: approved - a\u2028b', 'pending', null],
    ['- F1-01#1 approved', 'pending', null],
  ])('reads the review line «%s»', (line, reviewStatus, reviewNote) => {
    const journal = parseRunJournal(`${ENTRY}\n- Decisions: one\n## Review\n${line}`);
    expect(journal.decisions).toEqual([expect.objectContaining({ reviewStatus, reviewNote })]);
  });

  it.each([
    ['3 of 10', { done: 3, total: 10, pct: 30 }],
    ['3   of\t10   (  30  %  )', { done: 3, total: 10, pct: 30 }],
    ['3 OF 10(31%)', { done: 3, total: 10, pct: 31 }],
    ['3 of 10 (31)', { done: 3, total: 10, pct: 30 }],
    ['3 of 10 ( %)', { done: 3, total: 10, pct: 30 }],
    ['3 of 10 (31 % x', { done: 3, total: 10, pct: 30 }],
    ['1 2 of 0', { done: 2, total: 0, pct: 0 }],
    ['3of 10', null],
    ['3 of10', null],
    ['3 off 10', null],
    ['3 of x', null],
    ['none', null],
  ])('reads the starting progress «%s»', (raw, progress) => {
    expect(parseRunJournal(`## Preflight\n- Starting progress: ${raw}`).preflight.progressStart).toEqual(progress);
  });

  it('reads the progress before and after of the closing, with or without the second one', () => {
    const both = parseRunJournal('## Closing\n- Progress: 1 of 4 (25%) → 2 of 4 ( 50 % )').closing!;
    expect([both.progressBefore, both.progressAfter]).toEqual([
      { done: 1, total: 4, pct: 25 },
      { done: 2, total: 4, pct: 50 },
    ]);
    const one = parseRunJournal('## Closing\n- Progress: 1 of 4').closing!;
    expect(one.progressAfter).toEqual({ done: 1, total: 4, pct: 25 });
    expect(parseRunJournal('## Closing\n- Progress: soon').closing!.progressBefore).toBeNull();
  });

  it.each([
    ['- F1-01 — keep it', [['F1-01', 'keep it', 'pending']]],
    ['- F1-01\t-\t [autopilot] keep it [approved]', [['F1-01', 'keep it', 'approved']]],
    ['- F1-01: keep', []],
    ['- F1-01 —', []],
    ['- F1-01', []],
    ['- other — x', []],
  ])('reads the closing decision «%s»', (line, expected) => {
    const closing = parseRunJournal(`## Closing\n**Decisions [autopilot]**\n${line}`).closing!;
    expect(closing.ownerDecisions.map((d) => [d.taskId, d.text, d.reviewStatus])).toEqual(expected);
  });

  it('trims the inline values of the owner boundary and of what the preflight settled', () => {
    const preflight = parseRunJournal(
      '## Preflight\n- Owner boundary: \t keep the API \t\n- Settled in the preflight:\tuse tabs\n- Settled in preflight:use spaces\n- Owner boundary:',
    ).preflight;
    expect(preflight.ownerBoundary).toEqual(['keep the API']);
    expect(preflight.settledInPreflight).toEqual(['use tabs', 'use spaces']);
  });

  it('reads long runs of repeated characters in linear time', () => {
    const n = 20_000;
    const started = Date.now();
    parseRunJournal(
      [
        '## Preflight',
        `- Starting progress: ${'1 '.repeat(n)}`,
        `- Conductor: ${'[a](conversation://'.repeat(n)}`,
        `- Owner boundary:${'\t'.repeat(n)}`,
        '## Tasks',
        `- 09:00${'\t'.repeat(n)}x`,
        `### F1-01 —${'\t'.repeat(n)}`,
        `- Duration: ${'1'.repeat(n)} ${'1.'.repeat(n)}`,
        `- Tier: ${'('.repeat(n)}`,
        `- Decisions: ${'[revisar:'.repeat(n)}; a${'\t'.repeat(n)}b [approved]`,
        `- Commits: core abc1234 —${'\t'.repeat(n)}`,
        `- Cancelled: F1-02 → F1-03 —${'\t'.repeat(n)}`,
        `- Surprises: conflict ${'(pending:'.repeat(n)}`,
        `- Escalation: escalated ${'mid '.repeat(n)}`,
        '## Review',
        `- F1-01#1: approved —${'\t'.repeat(n)}`,
        `${'<!--pr-review:'.repeat(n)} x pending${' '.repeat(n)}`,
      ].join('\n'),
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
