import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIdea, nodeFiles, readPlanCommandSnapshot, readPlanInbox, readPlanJournals, readPlanTelemetry } from './node';

describe('core/reader/node journal, inbox and telemetry helpers', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'plan-relay-reader-node-'));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('reads journals, inbox and telemetry from a plan folder on disk', async () => {
    const planDir = join(tempDir, 'agent_plans', 'demo');
    await mkdir(join(planDir, 'phase-1-core'), { recursive: true });
    await mkdir(join(planDir, 'notes'), { recursive: true });

    await writeFile(
      join(planDir, 'plan.json'),
      JSON.stringify({ contract: 1, name: 'demo', source: null, created: '2026-12-03T00:00Z', language: 'pt-BR' }),
      'utf8',
    );
    await writeFile(join(planDir, 'phase-1-core', 'PHASE.md'), '# Fase 1 - Core\n', 'utf8');
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-01-code.md'),
      'Status: done\nType: code\nStarted: 2026-12-03T09:00Z\nFinished: 2026-12-03T09:15Z\n\n# F1-01 - Done\n',
      'utf8',
    );
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-02-decision.md'),
      `Status: in-progress
Type: decision
Blocked by: F1-01

# F1-02 - Escolher modo

## Log

### 2026-12-03 — sessão 1 (piloto)
- Opções:
  - **A (recomendada).** Rápido — baixa complexidade.
  - **B.** Completo — mais controle.
- Next step: Waiting on owner: escolher entre A e B
`,
      'utf8',
    );
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-03-human.md'),
      `Status: ready
Type: human

# F1-03 - Conferir ambiente

## Passos

1. Rodar checagem local.

## Done when

- [ ] Checagem concluída.
`,
      'utf8',
    );
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-03.md'),
      `# Piloto — agent_plans/demo — 2026-12-03

## Preflight
- Paralelo: 2 · Workspace: inherit · Decisões: prepare

## Tasks
### 09:15 F1-01 - COMPLETED
- Nível: mid (flash)
- Feito: Concluída.
- Decisões [autopilot]: Manter interface pura — facilita reuso
- Espera do dono: —
- Commits: abc1234
- Canceladas: —
- Imprevistos: —
- Escalada: —
`,
      'utf8',
    );

    const journalsRes = await readPlanJournals(planDir);
    expect(journalsRes.journals).toHaveLength(1);
    expect(journalsRes.latest?.decisions).toHaveLength(1);

    const telemetryRes = await readPlanTelemetry(planDir);
    expect('error' in telemetryRes).toBe(false);
    if (!('error' in telemetryRes)) {
      expect(telemetryRes.telemetry.totalRuns).toBe(1);
      expect(telemetryRes.telemetry.models.flash).toBe(1);
      expect(telemetryRes.telemetry.averageTaskMinutes).toBe(15);
    }

    const inboxRes = await readPlanInbox(planDir);
    expect('error' in inboxRes).toBe(false);
    if (!('error' in inboxRes)) {
      expect(inboxRes.decisions).toBe(1);
      expect(inboxRes.humans).toBe(1);
    }

    const snapshot = await readPlanCommandSnapshot(planDir);
    expect('error' in snapshot).toBe(false);
    if (!('error' in snapshot)) {
      expect(snapshot.status.name).toBe('demo');
      expect(snapshot.inbox.items.map((i) => i.id)).toEqual(['F1-02', 'F1-03']);
      expect(snapshot.latestJournal?.file).toBe('notes/run-2026-12-03.md');
      expect(snapshot.telemetry.totalTaskMinutes).toBe(15);
    }
  });

  it('returns folderMissing failures safely when plan folder does not exist', async () => {
    const missing = join(tempDir, 'missing');
    expect(await readPlanJournals(missing)).toEqual({ journals: [], latest: null });
    expect(await readPlanTelemetry(missing)).toEqual({ error: { code: 'folderMissing', args: [missing] } });
    expect(await readPlanInbox(missing)).toEqual({ error: { code: 'folderMissing', args: [missing] } });
    expect(await readPlanCommandSnapshot(missing)).toEqual({ error: { code: 'folderMissing', args: [missing] } });
  });

  it('propagates non-missing fs errors in nodeFiles and createIdea io errors', async () => {
    const blockerFile = join(tempDir, 'agent_plans');
    await writeFile(blockerFile, 'not a dir', 'utf8');

    await expect(nodeFiles.read(tempDir)).rejects.toThrow();
    await expect(nodeFiles.list('bad\0path')).rejects.toThrow();

    const ioRes = await createIdea({ workspaceDir: tempDir, title: 'Blocked idea' });
    expect(ioRes.ok).toBe(false);
    if (!ioRes.ok) {
      expect(ioRes.code).toBe('io_error');
    }
  });
});
