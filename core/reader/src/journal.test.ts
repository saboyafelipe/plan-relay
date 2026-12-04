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
- Decisões [autopilot]: Usar mapa imutável — evita mutação acidental; alternativa: objeto mutável.; Manter assinatura pura — facilita reuso em webview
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
- Decisions [autopilot]: Use pure parser — avoids Node deps; Pick flat DTO — simpler IPC
- Commits: 1234567

<!-- pr-review: F1-01#1 approved -->
<!-- pr-review: F1-01#2 needs-review check backward compat -->
`;
    const parsed = parseRunJournal(withComments, 'notes/run-2026-12-05.md');
    expect(parsed.decisions[0]?.reviewStatus).toBe('approved');
    expect(parsed.decisions[1]?.reviewStatus).toBe('needs-review');
    expect(parsed.decisions[1]?.reviewNote).toBe('check backward compat');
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
