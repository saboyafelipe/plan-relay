import { outcomeOf, shouldOpen, showsReopen } from './open';

describe('shouldOpen: when the pane opens by itself', () => {
  it('terminal, session.start, with agent_plans/: opens', () => {
    expect(shouldOpen({ trigger: 'session.start', surface: 'terminal', hasPlans: true })).toBe(true);
  });

  it('terminal, session.start, without agent_plans/: does not open', () => {
    expect(shouldOpen({ trigger: 'session.start', surface: 'terminal', hasPlans: false })).toBe(false);
  });

  it('Desktop, session.start with no surface attached yet: does not open (the attach does)', () => {
    expect(shouldOpen({ trigger: 'session.start', surface: null, hasPlans: true })).toBe(false);
  });

  it('Desktop, session.attach, with agent_plans/: opens', () => {
    expect(shouldOpen({ trigger: 'session.attach', surface: 'desktop', hasPlans: true })).toBe(true);
  });

  it('Desktop, session.attach, without agent_plans/: does not open', () => {
    expect(shouldOpen({ trigger: 'session.attach', surface: 'desktop', hasPlans: false })).toBe(false);
  });

  it('VS Code: never opens by itself, neither at start nor at attach', () => {
    expect(shouldOpen({ trigger: 'session.start', surface: 'vscode', hasPlans: true })).toBe(false);
    expect(shouldOpen({ trigger: 'session.attach', surface: 'vscode', hasPlans: true })).toBe(false);
  });

  it('a phone attaching: does not open by itself', () => {
    expect(shouldOpen({ trigger: 'session.attach', surface: 'mobile', hasPlans: true })).toBe(false);
  });

  it('the reopen command: opens on request, with or without agent_plans/', () => {
    expect(shouldOpen({ trigger: 'command', surface: null, hasPlans: true })).toBe(true);
    expect(shouldOpen({ trigger: 'command', surface: null, hasPlans: false })).toBe(true);
  });

  it("the band's button: opens on request", () => {
    expect(shouldOpen({ trigger: 'button', surface: 'desktop', hasPlans: false })).toBe(true);
  });
});

describe('showsReopen: when the band above the prompt shows the reopen button', () => {
  const closed = { surface: 'desktop' as const, isPaneOpen: false, hasSurvey: false, hasPlans: true };

  it('Desktop, pane closed, with agent_plans/, no survey: shows', () => {
    expect(showsReopen(closed)).toBe(true);
  });

  it('the pane already open: does not show', () => {
    expect(showsReopen({ ...closed, isPaneOpen: true })).toBe(false);
  });

  it('a survey holds the band: yields to it', () => {
    expect(showsReopen({ ...closed, hasSurvey: true })).toBe(false);
  });

  it('without agent_plans/: does not show (the command still opens the pane)', () => {
    expect(showsReopen({ ...closed, hasPlans: false })).toBe(false);
  });

  it('terminal, VS Code and a phone: never show', () => {
    for (const surface of ['terminal', 'vscode', 'mobile'] as const) expect(showsReopen({ ...closed, surface })).toBe(false);
  });
});

describe('outcomeOf: what $.ui.open answered', () => {
  it('isPlaced true: placed', () => {
    expect(outcomeOf({ ok: true, value: { isPlaced: true } })).toEqual({ kind: 'placed' });
  });

  it('isPlaced false (Desktop before the attach, a narrow terminal): waiting, with the reason', () => {
    expect(outcomeOf({ ok: true, value: { isPlaced: false, reason: 'no-surface: none attached' } })).toEqual({
      kind: 'waiting',
      reason: 'no-surface: none attached',
    });
  });

  it('a rejection (no-surface in a -p run): refused, with the message, never thrown', () => {
    expect(outcomeOf({ ok: false, error: new Error('no-surface') })).toEqual({ kind: 'refused', reason: 'no-surface' });
    expect(outcomeOf({ ok: false, error: 'no-surface' })).toEqual({ kind: 'refused', reason: 'no-surface' });
  });
});
