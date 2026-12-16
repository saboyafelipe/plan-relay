import { stringsFor } from '@plan-relay/i18n';
import { fakeElements, press, textOf, type UiNode } from '../testing/ui';
import { clearActionState, reporter, stateRows } from './action-state';
import { focusReturn } from './confirm';

const x = stringsFor('en');
const draws = { count: 0 };
const ctx = { el: fakeElements(), x, agent: { redraw: () => draws.count++ } };

describe('the state of an action', () => {
  beforeEach(() => {
    clearActionState();
    draws.count = 0;
  });

  it('shows only on the row that holds the button it was pressed from', () => {
    reporter('run:F1-01', ctx.agent.redraw);
    expect(stateRows(ctx, ['run:F1-01', 'copy:F1-01'])).toHaveLength(1);
    expect(stateRows(ctx, ['run:F1-02'])).toEqual([]);
    clearActionState();
    expect(stateRows(ctx, ['run:F1-01'])).toEqual([]);
  });

  it('a late answer of a replaced action changes nothing, and neither does a late Dismiss of an old line', () => {
    const first = reporter('run:F1-01', ctx.agent.redraw);
    const [oldLine] = stateRows(ctx, ['run:F1-01']) as [UiNode];
    const second = reporter('run:F1-02', ctx.agent.redraw);
    const before = draws.count;
    first.sent();
    expect(draws.count).toBe(before);
    // The old line was drawn before the second action took its place: its Dismiss must not drop the new one.
    press(oldLine, 'action-state-dismiss');
    const [newLine] = stateRows(ctx, ['run:F1-02']) as [UiNode];
    expect(textOf(newLine)).toContain(x.t('action.dismiss'));
    second.dropped('no session');
    expect(textOf(stateRows(ctx, ['run:F1-02'])[0] as UiNode)).toContain(x.t('action.dropped', 'no session'));
    // Dismissing the one shown hands the focus to the button it came from, once.
    press(stateRows(ctx, ['run:F1-02'])[0] as UiNode, 'action-state-dismiss');
    expect(stateRows(ctx, ['run:F1-02'])).toEqual([]);
    expect(focusReturn()).toBe('run:F1-02');
  });
});
