// The forecast of a plan as the card shows it: the table rows, the tokens and the notices, already as text.
// Pure, no DOM: the hosts that draw without HTML use it too.
import type { Strings } from '@plan-relay/i18n';
import { formatTokens } from './detail';
import { shortDuration } from './duration';
import type { PlanView } from './view';

/** The most rows the forecast has (contract.md, «Forecast»): a table this long may still get shorter with more workers. */
const MAX_ROWS = 16;

const SIZES_FILE = 'agent_plans/_sizes.tsv';

export interface ForecastView {
  rows: { workers: number; time: string }[];
  /** Said on the last row when more workers do not shorten the time; absent when the table stops at its limit. */
  enough?: string;
  tokens: string;
  /** The owner tasks, the unsized ones, the corrected tiers and a malformed project table, in that order. */
  notices: string[];
}

/** `undefined` without a forecast: there is no card to draw. */
export function forecastView(p: Pick<PlanView, 'forecast' | 'tasks'>, x: Strings): ForecastView | undefined {
  const f = p.forecast;
  if (!f) return undefined;
  const size = new Map(p.tasks.map((t) => [t.id, t.size]));
  const written = (id: string): string => {
    const value = size.get(id);
    return value === undefined ? id : `${id} (Size: ${value})`;
  };
  const notices: string[] = [];
  if (f.owner.length > 0) notices.push(x.t('forecast.owner', f.owner.join(', ')));
  if (f.unsized.length > 0) notices.push(x.t('forecast.unsized', f.unsized.map(written).join(', ')));
  if (f.corrected.minutes.length > 0) notices.push(x.t('forecast.minutesCorrected', f.corrected.minutes.join(', ')));
  if (f.corrected.tokens.length > 0) notices.push(x.t('forecast.tokensCorrected', f.corrected.tokens.join(', ')));
  if (f.table === 'invalid') notices.push(x.t('forecast.table', SIZES_FILE));
  return {
    rows: f.workers.map((l) => ({
      workers: l.workers,
      time: x.t('forecast.range', shortDuration(l.minutes.min, x), shortDuration(l.minutes.max, x)),
    })),
    ...(f.workers.length < MAX_ROWS ? { enough: x.t('forecast.enough') } : {}),
    tokens: x.t('forecast.tokens', formatTokens(f.tokens.min, x), formatTokens(f.tokens.max, x)),
    notices,
  };
}
