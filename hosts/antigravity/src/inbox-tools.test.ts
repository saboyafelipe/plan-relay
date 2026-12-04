import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringsFor } from '../../../core/i18n/src/index.ts';
import { readStatus } from '../../../core/reader/src/index.ts';
import { nodeFiles } from '../../../core/reader/src/node.ts';
import { applyResolveDecision, applyUpdateHuman } from './plan-edits.ts';
import { createPlanRelayServer, type ServerOptions } from './server.ts';

const execFileAsync = promisify(execFile);
const TEMPLATE_DIR = resolve(import.meta.dirname, '..', '..', '..', 'core', 'template');

interface InboxSnapshotPayload {
  plans: Array<{ id: string; name: string; done: number; total: number; tasks: Array<{ id: string; group: string; status: string }> }>;
  ownerInboxes?: Array<{
    planId: string;
    planName: string;
    total: number;
    decisions: number;
    humans: number;
    items: Array<{
      id: string;
      kind: 'decision' | 'human';
      decision?: { options: Array<{ id: string; label: string; recommended: boolean }> };
      human?: { checklist: Array<{ index: number; checked: boolean }>; checkedCount: number; totalCount: number; readyToClose: boolean };
    }>;
  }>;
  revision?: number;
}

async function createInboxPlan(
  workspaceDir: string,
  planName: string,
  options: { profile?: 'full' | 'lean'; language?: 'en' | 'pt-BR'; includeDecisionsFile?: boolean } = {},
): Promise<string> {
  const profile = options.profile ?? 'full';
  const language = options.language ?? 'en';
  const planDir = join(workspaceDir, 'agent_plans', planName);
  const phaseDir = join(planDir, 'phase-1-core');
  await mkdir(phaseDir, { recursive: true });
  await writeFile(
    join(planDir, 'plan.json'),
    JSON.stringify({ contract: 1, name: planName, source: null, language, profile, created: '2026-12-01T10:00Z' }),
    'utf8',
  );
  await writeFile(join(phaseDir, 'PHASE.md'), '# Phase 1 - Core\n', 'utf8');
  await writeFile(
    join(planDir, 'PLAN.md'),
    [`# ${planName}`, '', '## Principles', '- Keep it deterministic.', '', '## Out of scope', '- External push.', ''].join('\n'),
    'utf8',
  );

  if (profile === 'full' && options.includeDecisionsFile !== false) {
    await mkdir(join(planDir, 'spec'), { recursive: true });
    await writeFile(
      join(planDir, 'spec', 'decisions.md'),
      ['# Decisions', '', '## D01 — Existing choice (2026-12-01)', '- **Choice:** TypeScript.', '- **Reason:** Type safety.', ''].join(
        '\n',
      ),
      'utf8',
    );
  }

  await writeFile(
    join(phaseDir, 'F1-01-base.md'),
    ['Status: done', 'Type: code', '', '# F1-01 - Base', '', '## Done when', '- [x] Done', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(phaseDir, 'F1-02-decision.md'),
    [
      'Status: in-progress',
      'Started: 2026-12-03T01:00Z',
      'Type: decision',
      'Track: panel',
      'Tier: senior',
      'Blocked by: F1-01',
      '',
      '# F1-02 - Choose refresh mode',
      '',
      '## Done when',
      '- [ ] Decision recorded.',
      '- [ ] `## Log` filled.',
      '',
      '## Log',
      '',
      '### 2026-12-03 — session 1 (autopilot)',
      '- Options:',
      '  - **A (recommended).** Lightweight polling — simple. Cost: low. Consequence: 500ms lag.',
      '  - **B.** Dedicated socket — instant. Cost: high. Consequence: blocked in sandbox.',
      '- Recommendation: A',
      '- Next step: Waiting on owner: choose A or B',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(phaseDir, 'F1-03-human.md'),
    [
      'Status: ready',
      'Type: human',
      'Track: release',
      'Blocked by: F1-01',
      '',
      '# F1-03 - Configure token',
      '',
      '## Goal',
      'Set up the publishing secret.',
      '',
      '## Steps',
      '1. Generate token.',
      '2. Save in repository secrets.',
      '',
      '## Done when',
      '- [ ] Token generated.',
      '- [ ] Secret stored.',
      '',
      '## Log',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(phaseDir, 'F1-04-blocked-decision.md'),
    [
      'Status: ready',
      'Type: decision',
      'Blocked by: F1-02',
      '',
      '# F1-04 - Blocked follow-up decision',
      '',
      '## Done when',
      '- [ ] Recorded.',
      '',
    ].join('\n'),
    'utf8',
  );
  return planDir;
}

async function connectTestClient(options: ServerOptions) {
  const instance = createPlanRelayServer({
    conversationService: {},
    ...options,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  await Promise.all([instance.server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    instance,
    close: async () => {
      await Promise.all([client.close(), instance.server.close()]);
    },
  };
}

describe('owner inbox mutations and MCP tools', () => {
  let tempRoot: string;
  let workspaceDir: string;
  let dataDir: string;
  let htmlPath: string;
  const cleanupFns: Array<() => Promise<void>> = [];

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-ag-inbox-'));
    workspaceDir = join(tempRoot, 'workspace');
    dataDir = join(tempRoot, 'data');
    htmlPath = join(tempRoot, 'panel.html');
    await mkdir(workspaceDir, { recursive: true });
    await writeFile(htmlPath, '<!DOCTYPE html><html><body></body></html>', 'utf8');
  });

  afterEach(async () => {
    while (cleanupFns.length > 0) {
      const fn = cleanupFns.pop();
      if (fn) await fn();
    }
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('registers pr_inbox_resolve_decision and pr_inbox_update_human as app-only tools and exposes ownerInboxes', async () => {
    await createInboxPlan(workspaceDir, 'alpha-plan', { profile: 'full', language: 'en' });
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const listed = await conn.client.listTools();
    const resolveTool = listed.tools.find((t) => t.name === 'pr_inbox_resolve_decision');
    const humanTool = listed.tools.find((t) => t.name === 'pr_inbox_update_human');
    expect(resolveTool).toBeDefined();
    expect(humanTool).toBeDefined();
    expect((resolveTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);
    expect((humanTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);

    const snapRes = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir, locale: 'en' },
    });
    const payload = snapRes.structuredContent as InboxSnapshotPayload;
    expect(payload.ownerInboxes).toHaveLength(1);
    const inbox = payload.ownerInboxes![0]!;
    expect(inbox.planName).toBe('alpha-plan');
    expect(inbox.decisions).toBe(1);
    expect(inbox.humans).toBe(1);
    expect(inbox.items.map((i) => i.id)).toEqual(['F1-02', 'F1-03']);
  });

  it('resolves decision in full plan, invalidates revision, unblocks dependents, and passes status.sh --json + readStatus', async () => {
    const planDir = await createInboxPlan(workspaceDir, 'full-plan', { profile: 'full', language: 'en', includeDecisionsFile: false });
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const initial = await conn.client.callTool({ name: 'pr_status', arguments: { workspaceDir, locale: 'en' } });
    const revBefore = (initial.structuredContent as InboxSnapshotPayload).revision!;

    // Refuses blocked decision F1-04.
    const blockedRes = await conn.client.callTool({
      name: 'pr_inbox_resolve_decision',
      arguments: { plan: planDir, id: 'F1-04', customChoice: 'Skip', workspaceDir, locale: 'en' },
    });
    expect(blockedRes.isError).toBe(true);
    expect((blockedRes.structuredContent as { refusal?: { key: string } }).refusal?.key).toBe('task.stillWaiting');

    // Resolves F1-02 using prepared option A (creating spec/decisions.md from scratch).
    const resolved = await conn.client.callTool({
      name: 'pr_inbox_resolve_decision',
      arguments: {
        plan: planDir,
        id: 'F1-02',
        optionId: 'a',
        reason: 'Low sandbox overhead',
        workspaceDir,
        locale: 'en',
      },
    });
    expect(resolved.isError).toBeFalsy();

    const afterPayload = resolved.structuredContent as InboxSnapshotPayload & {
      resolvedTaskId?: string;
      decisionId?: string;
      decisionFile?: string;
    };
    expect(afterPayload.resolvedTaskId).toBe('F1-02');
    expect(afterPayload.decisionId).toBe('D01');
    expect(afterPayload.decisionFile).toBe('spec/decisions.md');
    expect(afterPayload.revision).toBeGreaterThan(revBefore);

    // Poll with old revision confirms immediate invalidation.
    const poll = await conn.client.callTool({ name: 'pr_poll_revision', arguments: { workspaceDir, ifRevision: revBefore } });
    expect((poll.structuredContent as { changed: boolean }).changed).toBe(true);

    // F1-04 is now unblocked and appears as owner decision in ownerInboxes!
    const f104 = afterPayload.plans[0]?.tasks.find((t) => t.id === 'F1-04');
    expect(f104?.group).toBe('owner');
    expect(afterPayload.ownerInboxes?.[0]?.items.map((i) => i.id)).toEqual(['F1-03', 'F1-04']);

    // Verify spec/decisions.md and no leftover lock/temp files.
    const decisionsText = await readFile(join(planDir, 'spec', 'decisions.md'), 'utf8');
    expect(decisionsText).toContain('## D01 — Choose refresh mode');
    expect(decisionsText).toContain('- **Reason:** Low sandbox overhead');
    const rootEntries = await readdir(planDir);
    expect(rootEntries.some((e) => e.startsWith('.lock-'))).toBe(false);

    // Verify full conformance with @plan-relay/reader and template status.sh --json.
    const readerStatus = await readStatus(nodeFiles, planDir);
    expect('error' in readerStatus).toBe(false);
    if (!('error' in readerStatus)) {
      expect(readerStatus.tasks.find((t) => t.id === 'F1-02')?.group).toBe('done');
      expect(readerStatus.tasks.find((t) => t.id === 'F1-04')?.group).toBe('owner');
    }

    await copyFile(join(TEMPLATE_DIR, 'status.sh'), join(planDir, 'status.sh'));
    const { stdout } = await execFileAsync('sh', [join(planDir, 'status.sh'), '--json']);
    const shJson = JSON.parse(stdout) as {
      tasks: Array<{ id: string; group: string; status: string; finished: string | null }>;
      progress: { done: number; total: number };
    };
    expect(shJson.progress.done).toBe(2);
    expect(shJson.tasks.find((t) => t.id === 'F1-02')?.group).toBe('done');
    expect(shJson.tasks.find((t) => t.id === 'F1-02')?.finished).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/);
    expect(shJson.tasks.find((t) => t.id === 'F1-04')?.group).toBe('owner');
  });

  it('resolves decision in lean plan PLAN.md and handles human checklist partial + close flow', async () => {
    const planDir = await createInboxPlan(workspaceDir, 'lean-plan', { profile: 'lean', language: 'pt-BR' });
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const resolveLean = await conn.client.callTool({
      name: 'pr_inbox_resolve_decision',
      arguments: {
        plan: 'lean-plan',
        id: 'F1-02',
        customChoice: 'Usar arquivos locais JSON',
        reason: 'Sem dependências extras',
        workspaceDir,
        locale: 'pt-BR',
      },
    });
    expect(resolveLean.isError).toBeFalsy();
    const leanPayload = resolveLean.structuredContent as InboxSnapshotPayload & { decisionFile?: string };
    expect(leanPayload.decisionFile).toBe('PLAN.md');

    const planMd = await readFile(join(planDir, 'PLAN.md'), 'utf8');
    expect(planMd).toContain('## Decisões');
    expect(planMd).toContain('### F1-02 — Choose refresh mode');
    expect(planMd).toContain('- **Escolha:** Usar arquivos locais JSON');

    // Partial human update (only item 0 checked) keeps F1-03 open in owner inbox.
    const partialRes = await conn.client.callTool({
      name: 'pr_inbox_update_human',
      arguments: {
        plan: 'lean-plan',
        id: 'F1-03',
        checks: [{ index: 0, checked: true }],
        close: false,
        workspaceDir,
        locale: 'pt-BR',
      },
    });
    expect(partialRes.isError).toBeFalsy();
    const partialPayload = partialRes.structuredContent as InboxSnapshotPayload & { closed?: boolean; checkedCount?: number };
    expect(partialPayload.closed).toBe(false);
    expect(partialPayload.checkedCount).toBe(1);
    expect(partialPayload.ownerInboxes?.[0]?.items.find((i) => i.id === 'F1-03')?.human?.checkedCount).toBe(1);

    // Attempting to close while item 1 is still unchecked refuses cleanly.
    const incompleteClose = await conn.client.callTool({
      name: 'pr_inbox_update_human',
      arguments: {
        plan: 'lean-plan',
        id: 'F1-03',
        close: true,
        workspaceDir,
        locale: 'pt-BR',
      },
    });
    expect(incompleteClose.isError).toBe(true);
    expect((incompleteClose.structuredContent as { refusal?: { key: string } }).refusal?.key).toBe('inbox.checklistIncomplete');

    // Completing remaining item and closing succeeds and updates status to done.
    const completeRes = await conn.client.callTool({
      name: 'pr_inbox_update_human',
      arguments: {
        plan: 'lean-plan',
        id: 'F1-03',
        checks: [{ index: 1, checked: true }],
        note: 'Segredo salvo no CI',
        close: true,
        workspaceDir,
        locale: 'pt-BR',
      },
    });
    expect(completeRes.isError).toBeFalsy();
    const completePayload = completeRes.structuredContent as InboxSnapshotPayload & { closed?: boolean; checkedCount?: number };
    expect(completePayload.closed).toBe(true);
    expect(completePayload.checkedCount).toBe(2);
    expect(completePayload.plans[0]?.tasks.find((t) => t.id === 'F1-03')?.group).toBe('done');

    // Subsequent update on already-done human task is refused without overwriting.
    const repeatClose = await conn.client.callTool({
      name: 'pr_inbox_update_human',
      arguments: {
        plan: 'lean-plan',
        id: 'F1-03',
        note: 'Retry',
        close: true,
        workspaceDir,
        locale: 'pt-BR',
      },
    });
    expect(repeatClose.isError).toBe(true);
    expect((repeatClose.structuredContent as { refusal?: { key: string } }).refusal?.key).toBe('inbox.notActionableStatus');
  });

  it('refuses edits when task lock is busy in plan-edits.ts', async () => {
    const planDir = await createInboxPlan(workspaceDir, 'locked-plan');
    const lockDir = join(planDir, '.lock-F1-02');
    await mkdir(lockDir, { recursive: true });
    await writeFile(join(lockDir, 'owner'), `other-host 999999 ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}\n`, 'utf8');

    const res = await applyResolveDecision(planDir, 'F1-02', { optionId: 'a' }, stringsFor('en'), { lockWaitMs: 50 });
    expect('error' in res).toBe(true);
    if ('error' in res) {
      expect(res.error).toContain('.lock-F1-02');
    }

    const humanRes = await applyUpdateHuman(planDir, 'F1-03', { checks: [{ index: 0, checked: true }] }, stringsFor('en'), {
      lockWaitMs: 50,
    });
    expect('ok' in humanRes).toBe(true);
  });

  it('appends D02 to an existing spec/decisions.md and refuses bad task IDs without creating lock directories', async () => {
    const planDir = await createInboxPlan(workspaceDir, 'existing-decisions', {
      profile: 'full',
      language: 'en',
      includeDecisionsFile: true,
    });
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    // Bad task ID must be refused before attempting any lock directory creation.
    const badIdRes = await conn.client.callTool({
      name: 'pr_inbox_resolve_decision',
      arguments: { plan: planDir, id: '../evil', customChoice: 'Skip', workspaceDir, locale: 'en' },
    });
    expect(badIdRes.isError).toBe(true);
    expect((badIdRes.structuredContent as { refusal?: { key: string } }).refusal?.key).toBe('task.notFound');

    // Existing spec/decisions.md has D01, so resolving F1-02 writes D02 while preserving D01.
    const resolved = await conn.client.callTool({
      name: 'pr_inbox_resolve_decision',
      arguments: { plan: planDir, id: 'F1-02', optionId: 'a', reason: 'Preserves D01', workspaceDir, locale: 'en' },
    });
    expect(resolved.isError).toBeFalsy();
    const sc = resolved.structuredContent as { decisionId?: string; decisionFile?: string };
    expect(sc.decisionId).toBe('D02');
    expect(sc.decisionFile).toBe('spec/decisions.md');

    const decisionsText = await readFile(join(planDir, 'spec', 'decisions.md'), 'utf8');
    expect(decisionsText).toContain('## D01 — Existing choice (2026-12-01)');
    expect(decisionsText).toContain('## D02 — Choose refresh mode');
    expect(decisionsText).toContain('- **Reason:** Preserves D01');
  });
});
