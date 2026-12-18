import { describe, expect, it } from 'vitest';
import { clickOf } from './click';

describe('clickOf archive and summary', () => {
  it('turns archive-plan with a plan into the archive message', () => {
    expect(clickOf({ action: 'archive-plan', plan: 'demo' })).toEqual({ type: 'archive', plan: 'demo' });
  });

  it('turns open-summary with a plan into a local click', () => {
    expect(clickOf({ action: 'open-summary', plan: 'demo' })).toEqual({ type: 'openSummary', plan: 'demo' });
  });

  it('turns close-summary into a local click', () => {
    expect(clickOf({ action: 'close-summary' })).toEqual({ type: 'closeSummary' });
  });

  it('gives nothing when the plan is missing', () => {
    expect(clickOf({ action: 'archive-plan' })).toBeUndefined();
    expect(clickOf({ action: 'open-summary' })).toBeUndefined();
  });
});
