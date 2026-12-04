import { stringsFor } from '@plan-relay/i18n';
import type { OwnerInboxItem } from '@plan-relay/reader';
import { checklistProgressLabel, inboxSummaryText, ownerInboxView } from './inbox';

const EN = stringsFor('en');
const PT = stringsFor('pt-BR');

describe('core/panel ownerInboxView', () => {
  it('formats empty inbox with localized summary', () => {
    const view = ownerInboxView('/ws/agent_plans/demo', 'demo', [], PT);
    expect(view).toEqual({
      planId: '/ws/agent_plans/demo',
      planName: 'demo',
      total: 0,
      decisions: 0,
      humans: 0,
      summaryLabel: 'Nada esperando na caixa do dono.',
      items: [],
    });
    expect(inboxSummaryText(view, EN)).toBe('Nothing waiting in the owner inbox.');
  });

  it('maps decision options and human checklist items into localized panel views', () => {
    const items: OwnerInboxItem[] = [
      {
        id: 'F1-02',
        title: 'Choose transport',
        file: 'phase-1/F1-02.md',
        kind: 'decision',
        status: 'in-progress',
        inProgress: true,
        phase: 'phase-1',
        unblocks: 2,
        blockedBy: ['F1-01'],
        waitingOnOwner: 'choose A or B',
        decision: {
          prompt: 'choose A or B',
          recommendation: 'A',
          prepared: true,
          allowCustom: true,
          source: 'log',
          waitingOnOwner: 'choose A or B',
          options: [
            { id: 'a', label: 'A', description: 'Polling', cost: 'low', consequence: '500ms lag', recommended: true },
            { id: 'b', label: 'B', description: 'Socket', cost: 'high', consequence: 'sandbox blocked', recommended: false },
          ],
        },
      },
      {
        id: 'F1-03',
        title: 'Create key',
        file: 'phase-1/F1-03.md',
        kind: 'human',
        status: 'ready',
        inProgress: false,
        phase: 'phase-1',
        unblocks: 1,
        blockedBy: ['F1-01'],
        waitingOnOwner: null,
        human: {
          goal: 'Create registry token',
          steps: ['Open dashboard', 'Copy token'],
          checklist: [
            { index: 0, text: 'Token created', checked: true, line: 12, indented: false },
            { index: 1, text: 'Saved in CI', checked: false, line: 13, indented: false },
          ],
          checkedCount: 1,
          totalCount: 2,
          remainingCount: 1,
          readyToClose: false,
          waitingOnOwner: null,
        },
      },
    ];

    const enView = ownerInboxView('/ws/p', 'demo', items, EN);
    expect(enView.total).toBe(2);
    expect(enView.decisions).toBe(1);
    expect(enView.humans).toBe(1);
    expect(enView.summaryLabel).toBe('2 item(s) waiting on you (1 decision, 1 checklist)');
    expect(enView.items[0]?.decision?.options[0]?.recommended).toBe(true);
    expect(enView.items[1]?.human?.progressLabel).toBe('1/2 checked');

    const ptView = ownerInboxView('/ws/p', 'demo', items, PT);
    expect(ptView.summaryLabel).toBe('2 item(ns) esperando você (1 decisão, 1 checklist)');
    expect(ptView.items[1]?.human?.progressLabel).toBe('1/2 marcados');
    expect(checklistProgressLabel(2, 2, PT)).toBe('Pronta para fechar');
    expect(checklistProgressLabel(2, 2, EN)).toBe('Ready to close');
  });
});
