// The forecast block of an open plan card, drawn from the panel's view model (`forecastView`), with the texts of the
// VS Code card. The terminal has no table, so each number of workers is a line: the number in a column of one width and
// the time beside it, wrapping where the pane is narrow.
import type { Strings } from '@plan-relay/i18n';
import { forecastView, type PlanView } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';

/** The block of the plan `p`; nothing for a plan without a forecast. */
export function forecastRows(el: Elements, x: Strings, p: PlanView): RenderElement[] {
  const f = forecastView(p, x);
  if (!f) return [];
  const { Box, Text } = el;
  const workers = x.t('forecast.workers');
  const width = Math.max(workers.length, ...f.rows.map((r) => String(r.workers).length));
  const line = (key: string, first: string, second: string, tone: { dimColor?: true }) =>
    Box({
      key: `${key}:${p.id}`,
      flexDirection: 'row',
      columnGap: 2,
      children: [
        Box({ width, flexShrink: 0, children: [Text({ ...tone, wrap: 'wrap', children: first })] }),
        Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [Text({ ...tone, wrap: 'wrap', children: second })] }),
      ],
    });
  const rows = f.rows.map((row, i) => {
    const enough = f.enough !== undefined && i === f.rows.length - 1 ? ` · ${f.enough}` : '';
    return line(`forecast-row:${row.workers}`, String(row.workers), `${row.time}${enough}`, {});
  });
  const after = [f.tokens, ...f.notices, x.t('forecast.onlyExisting')].map((text, i) =>
    Text({ key: `forecast-line:${i}:${p.id}`, dimColor: true, wrap: 'wrap', children: text }),
  );
  return [
    Box({
      key: `forecast:${p.id}`,
      flexDirection: 'column',
      children: [
        Text({ key: `forecast-title:${p.id}`, weight: 'semibold', wrap: 'wrap', children: x.t('forecast.title') }),
        line('forecast-head', workers, x.t('forecast.time'), { dimColor: true }),
        ...rows,
        ...after,
      ],
    }),
  ];
}
