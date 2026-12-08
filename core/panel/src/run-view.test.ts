import { stringsFor } from '@plan-relay/i18n';
import { parseRunJournal, summarizeRunTelemetry } from '@plan-relay/reader';
import { formatEscalationRate, planCommandCenterView, runJournalReviewView, runTelemetryView } from './run-view';

const EN = stringsFor('en');
const PT = stringsFor('pt-BR');

const SAMPLE_JOURNAL = `# Piloto — agent_plans/demo — 2026-12-03

## Preflight
- Paralelo: 2 · Workspace: share · Decisões: decide

## Tasks
### 09:10 F1-01 - COMPLETED
- Nível: junior (flash_lite)
- Duration: 4 min
- Feito: Base ok.
- Decisões [autopilot]: Keep flat API [approved] — simpler IPC
- Espera do dono: —
- Commits: a1b2c3d
- Canceladas: —
- Imprevistos: —
- Escalada: —

### 09:20 F1-02 - COMPLETED
- Nível: mid → escalado para pro
- Duration: 10 min
- Feito: Fixed edge case.
- Decisões [autopilot]: [autopilot] Defer cache — avoids staleness; [autopilot] Pick default [needs-review]
- Espera do dono: resolver conflito e integrar wf-f1-02
- Commits: b2c3d4e
- Canceladas: —
- Imprevistos: merge conflict in src/server.ts (pending: wf-f1-02)
- Escalada: escalou de mid: timeout

## Closing
- Progresso: 0 de 4 (0 %) → 2 de 4 (50 %)

### Para o dono
**Commits por fazer push**
- a1b2c3d (F1-01), b2c3d4e (F1-02)
`;

describe('core/panel runJournalReviewView & runTelemetryView', () => {
  it('handles null journal and empty telemetry cleanly', () => {
    expect(runJournalReviewView(null, EN)).toBeNull();
    const emptyTel = runTelemetryView(summarizeRunTelemetry([]), PT);
    expect(emptyTel.totalRuns).toBe(0);
    expect(emptyTel.escalationRatePct).toBe(0);
    expect(emptyTel.averageTaskDurationLabel).toBe('—');
    expect(emptyTel.summaryLabel).toBe('Nenhuma corrida do piloto registrada ainda.');
    expect(formatEscalationRate(0.25)).toBe('25%');
    expect(formatEscalationRate(1 / 3)).toBe('33.3%');
  });

  it('keeps the fixed Antigravity model rows when telemetry is empty', () => {
    const emptyTel = runTelemetryView(summarizeRunTelemetry([]), EN);
    expect(emptyTel.models.map((m) => [m.model, m.count])).toEqual([
      ['flash_lite', 0],
      ['flash', 0],
      ['pro', 0],
      ['other', 0],
    ]);
  });

  it('shows a row per haiku/opus model the journal used, in tier order, and leaves other at zero', () => {
    const journal = `# Piloto — agent_plans/demo — 2026-12-04

## Tasks
### 10:00 F1-01 - COMPLETED
- Nível: senior (opus)

### 10:05 F1-02 - COMPLETED
- Nível: junior (haiku)

### 10:06 F1-03 - COMPLETED
- Nível: junior (haiku)
`;
    const telView = runTelemetryView(summarizeRunTelemetry([parseRunJournal(journal, 'notes/run-2026-12-04.md')]), EN);
    expect(telView.models.map((m) => [m.model, m.label, m.count, m.pct])).toEqual([
      ['haiku', 'haiku', 2, 67],
      ['opus', 'opus', 1, 33],
      ['other', 'other', 0, 0],
    ]);
  });

  it('mixes host models by tier and counts unknown models as other', () => {
    const journal = `# Piloto — agent_plans/demo — 2026-12-04

## Tasks
### 10:00 F1-01 - COMPLETED
- Nível: junior (haiku)

### 10:05 F1-02 - COMPLETED
- Nível: mid (flash)

### 10:06 F1-03 - COMPLETED
- Nível: mid (sonnet)

### 10:07 F1-04 - COMPLETED
- Duration: 1 min
`;
    const telView = runTelemetryView(summarizeRunTelemetry([parseRunJournal(journal, 'notes/run-2026-12-04.md')]), EN);
    expect(telView.models.map((m) => [m.model, m.count])).toEqual([
      ['flash_lite', 0],
      ['haiku', 1],
      ['flash', 1],
      ['sonnet', 1],
      ['pro', 0],
      ['other', 1],
    ]);
  });

  it('gives the tokens of each entry and a total of only the entries that have them', () => {
    const journal = `# Autopilot — agent_plans/demo — 2026-12-08

## Tasks
### 10:00 F1-01 - COMPLETED
- Tokens: 12,000

### 10:05 F1-02 - BLOCKED
- Done: no line

### 10:06 F1-03 - COMPLETED
- Tokens: 3456
`;
    const review = runJournalReviewView(parseRunJournal(journal, 'notes/run-2026-12-08.md'), EN);
    expect(review?.tokens).toEqual({
      entries: [
        { taskId: 'F1-01', line: 4, tokens: 12000 },
        { taskId: 'F1-02', line: 7, tokens: null },
        { taskId: 'F1-03', line: 10, tokens: 3456 },
      ],
      total: 15456,
    });
  });

  it('gives no token total when no entry has the line', () => {
    const review = runJournalReviewView(parseRunJournal(SAMPLE_JOURNAL, 'notes/run-2026-12-03.md'), EN);
    expect(review?.tokens.total).toBeNull();
    expect(review?.tokens.entries.map((e) => e.tokens)).toEqual([null, null]);
  });

  it('builds review, telemetry and command center views from parsed journals', () => {
    const parsed = parseRunJournal(SAMPLE_JOURNAL, 'notes/run-2026-12-03.md');
    const review = runJournalReviewView(parsed, EN);
    expect(review).not.toBeNull();
    if (!review) return;

    expect(review.statusLabel).toBe('closed');
    expect(review.workspaceMode).toBe('share');
    expect(review.approvedDecisionsCount).toBe(1);
    expect(review.pendingDecisionsCount).toBe(1);
    expect(review.needsReviewDecisionsCount).toBe(1);
    expect(review.conflicts).toHaveLength(1);
    expect(review.pendingPush.count).toBe(2);

    const tel = summarizeRunTelemetry([parsed]);
    const telView = runTelemetryView(tel, EN);
    expect(telView.totalExecutions).toBe(2);
    expect(telView.escalationCount).toBe(1);
    expect(telView.escalationRatePct).toBe(50);
    expect(telView.averageTaskDurationLabel).toBe('7 min');
    expect(telView.models.map((m) => [m.model, m.count, m.pct])).toEqual([
      ['flash_lite', 1, 50],
      ['flash', 0, 0],
      ['pro', 1, 50],
      ['other', 0, 0],
    ]);
    expect(telView.summaryLabel).toBe('1 run(s) · 2 execution(s) · escalation 50% · avg task 7 min');

    const center = planCommandCenterView(
      {
        planId: '/ws/agent_plans/demo',
        planName: 'demo',
        inbox: [],
        latestJournal: parsed,
        telemetry: tel,
      },
      PT,
    );
    expect(center.planName).toBe('demo');
    expect(center.inbox.total).toBe(0);
    expect(center.latestRun?.statusLabel).toBe('fechado');
    expect(center.telemetry.summaryLabel).toContain('1 corrida(s)');
  });
});
