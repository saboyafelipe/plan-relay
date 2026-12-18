// The History tab body: the done plans to archive, the cards of the archived plans and the summary screen of one of
// them. Pure: all the text coming from the plans is escaped.
import type { Strings } from '@plan-relay/i18n';
import { formatTokens } from './detail';
import { readableDate, shortDuration } from './duration';
import { historyView, phaseBand, summaryScreenView } from './history';
import { icon } from './icons';
import type { HistoryInput } from './input';
import { button, escapeHtml, labelled } from './util';
import type { HistoryCardView, PlanView, SummaryScreenView } from './view';

/** What the History body draws from. */
export interface HistoryBodyInput {
  plans: readonly PlanView[];
  history: readonly HistoryInput[];
  /** The archived plan folder whose summary screen is open. */
  summary?: string | undefined;
}

/** The PR link: an `<a>` only for an `http(s)` URL, plain text otherwise; nothing without a PR. */
function prLink(pr: string | null, x: Strings): string {
  if (pr === null || pr === '') return '';
  const label = escapeHtml(x.t('history.pr'));
  if (!/^https?:\/\//i.test(pr)) return `<span class="hc-pr">${label}: ${escapeHtml(pr)}</span>`;
  return `<a class="hc-pr" href="${escapeHtml(pr)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

/** The narrowest a phase is drawn, in hundredths of the band, so a phase of no length still shows. */
const MIN_SEGMENT = 0.5;

/**
 * The phases over the plan duration: a 100 by 8 SVG that stretches to the card width, one rectangle per phase at its
 * place. The panel CSP does not allow inline `style`, so the place and the width go in attributes (as the plan's stacked
 * bar does); the tooltip of each phase is its `<title>`.
 */
function band(card: HistoryCardView, x: Strings): string {
  const bars = phaseBand(card);
  if (!bars.length) return '';
  const segments = bars.map((b) => {
    const title = escapeHtml(x.t('history.phase', b.phase, readableDate(b.started), readableDate(b.finished)));
    const width = Math.max(b.width, MIN_SEGMENT);
    return `<rect class="hc-seg" x="${b.left}" y="0" width="${width}" height="8"><title>${title}</title></rect>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" class="hc-band" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(x.t('history.phases'))}">${segments.join('')}</svg>`;
}

/** The figures of a card: duration, tasks and tokens. */
function stats(card: HistoryCardView, x: Strings): string {
  const parts = [
    card.duration === null ? '' : `${escapeHtml(x.t('history.duration'))}: ${escapeHtml(shortDuration(card.duration, x))}`,
    escapeHtml(x.t('history.tasks', card.tasksDone)),
    escapeHtml(x.t('history.tokens', formatTokens(card.tokens, x))),
  ].filter((s) => s !== '');
  return `<div class="hc-stats">${parts.map((s) => `<span>${s}</span>`).join('')}</div>`;
}

/** The card of an archived plan: a button that opens the summary, the band, and the PR link outside the button. */
function archivedCard(card: HistoryCardView, x: Strings): string {
  const open = escapeHtml(x.t('history.openSummary', card.name));
  const archivedOn =
    card.archived === null ? '' : `<span class="hc-date">${escapeHtml(x.t('history.archivedOn', readableDate(card.archived)))}</span>`;
  const main = button(
    `class="hc-open" data-action="open-summary" data-plan="${escapeHtml(card.id)}" ${labelled(open)}`,
    `<span class="hc-name">${escapeHtml(card.name)}</span>${archivedOn}${stats(card, x)}${band(card, x)}`,
  );
  return `<li class="hcard">${main}${prLink(card.pr, x)}</li>`;
}

/** The card of a done plan waiting to be archived, with «Archive». */
function doneCard(p: PlanView, x: Strings): string {
  const label = escapeHtml(x.t('history.archiveLabel', p.name));
  const action = button(
    `class="btn pri" data-action="archive-plan" data-plan="${escapeHtml(p.id)}" ${labelled(label)}`,
    escapeHtml(x.t('history.archive')),
  );
  return `<li class="hcard todo"><span class="hc-name">${escapeHtml(p.name)}</span>${action}</li>`;
}

/** The summary screen: a popup with the card figures and the narrative as preformatted text, with «Close». */
function summaryScreen(s: SummaryScreenView, x: Strings): string {
  const c = s.card;
  const close = escapeHtml(x.t('detail.close'));
  const title = escapeHtml(x.t('history.summaryTitle', c.name));
  const head = `<div class="dh"><div class="dh-body"><h2 id="dlg-title">${title}</h2></div>${button(`class="ib" data-action="close-summary" ${labelled(close)}`, icon('close'))}</div>`;
  const field = (label: string, value: string): string => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`;
  const fields = [
    field(x.t('history.started'), readableDate(c.started)),
    field(x.t('history.finished'), readableDate(c.finished)),
    ...(c.duration === null ? [] : [field(x.t('history.duration'), shortDuration(c.duration, x))]),
  ];
  const counts = [
    x.t('history.tasks', c.tasksDone),
    x.t('history.cancelled', c.tasksCancelled),
    x.t('history.abandoned', c.tasksAbandoned),
    x.t('history.subtasks', c.subtasks),
    x.t('history.escalations', c.escalations),
    x.t('history.runs', c.runs),
    x.t('history.tokens', formatTokens(c.tokens, x)),
  ];
  const narrative = s.narrative.trim()
    ? `<pre class="hs-text">${escapeHtml(s.narrative)}</pre>`
    : `<p class="hs-empty">${escapeHtml(x.t('history.summaryEmpty'))}</p>`;
  const body = `<div class="db"><dl class="grid">${fields.join('')}</dl><ul class="hs-counts">${counts.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>${band(c, x)}${prLink(c.pr, x)}<div class="lbl">${escapeHtml(x.t('history.summaryNarrative'))}</div>${narrative}</div>`;
  const foot = `<div class="df">${button('class="btn" data-action="close-summary"', close)}</div>`;
  return `<dialog class="dlg hs" open aria-modal="true" aria-labelledby="dlg-title">${head}${body}${foot}</dialog>`;
}

/** The History tab body. */
export function historyBody(input: HistoryBodyInput, x: Strings): string {
  const view = historyView(input.plans, input.history);
  const screen = input.summary === undefined ? undefined : summaryScreenView(input.history, input.summary);
  const popup = screen ? summaryScreen(screen, x) : '';
  if (!view.toArchive.length && !view.archived.length) {
    return `<div data-body="history"><p class="empty">${escapeHtml(x.t('history.empty'))}</p>${popup}</div>`;
  }
  const todo = view.toArchive.length
    ? `<section class="hsec"><h2>${escapeHtml(x.t('history.toArchive', view.toArchive.length))}</h2><ul class="hlist">${view.toArchive.map((p) => doneCard(p, x)).join('')}</ul></section>`
    : '';
  const done = view.archived.length
    ? `<section class="hsec"><h2>${escapeHtml(x.t('history.archivedSection', view.archived.length))}</h2><ul class="hlist">${view.archived.map((c) => archivedCard(c, x)).join('')}</ul></section>`
    : '';
  return `<div data-body="history">${todo}${done}${popup}</div>`;
}
