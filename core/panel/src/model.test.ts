// The `./model` entry point carries the view model and the state transitions without the HTML render and without the DOM:
// a host that draws with something else (no webview, no `document`) imports it without pulling the render in.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = dirname(fileURLToPath(import.meta.url));
const ENTRY = join(SRC, 'model.ts');
const FROM = /(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s+'(\.{1,2}\/[^']+)'/g;

/** Modules that draw HTML or bind the page: none of them may be reachable from the entry point. */
const FORBIDDEN = [/^render.*\.ts$/, /^icons\.ts$/, /^page.*\.ts$/, /^controller\.ts$/, /^document\.ts$/, /^confirmation\.ts$/];

/** A use of the DOM in code (comments stripped first, so prose that says «document» does not count). */
const DOM_USE = /\b(?:document|window)\s*[.[]|\bHTML\w*Element\b|\bEventTarget\b/;

function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

function importsOf(file: string): string[] {
  return [...code(file).matchAll(FROM)].map((m) => resolve(dirname(file), `${m[1]}.ts`));
}

/** Every module reachable from `entry` through relative imports, type-only ones included. */
function reachable(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...importsOf(file));
  }
  return [...seen];
}

describe('panel model entry point', () => {
  it('exists and is the "./model" export of the package', () => {
    expect(existsSync(ENTRY)).toBe(true);
    const pkg = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./model']).toBe('./src/model.ts');
  });

  it('flags a forbidden module and a DOM use (the check itself)', () => {
    expect(FORBIDDEN.some((r) => r.test('render-plans.ts'))).toBe(true);
    expect(FORBIDDEN.some((r) => r.test('state.ts'))).toBe(false);
    expect(DOM_USE.test('const el = document.createElement("p")')).toBe(true);
    expect(DOM_USE.test('function f(root: HTMLElement) {}')).toBe(true);
    expect(DOM_USE.test('const n = state.documents.length')).toBe(false);
  });

  it('reaches no render, icon, page, controller, document or confirmation module', () => {
    const files = reachable(ENTRY).map((f) => basename(f));
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((f) => FORBIDDEN.some((r) => r.test(f)))).toEqual([]);
  });

  it('reaches no module that uses the DOM', () => {
    const users = reachable(ENTRY)
      .filter((f) => DOM_USE.test(code(f)))
      .map((f) => basename(f));
    expect(users).toEqual([]);
  });

  it('exports the view model, the state transitions and the pure layout rules', async () => {
    const model: Record<string, unknown> = await import('./model');
    const runtime = [
      // view.ts
      'planView',
      'ideasView',
      'nowView',
      'depthOf',
      'IDEA_ACTIONS',
      // filter.ts, without the HTML `highlight`
      'EMPTY_FILTERS',
      'EMPTY_NOW_FILTERS',
      'EMPTY_IDEAS_FILTERS',
      'termsOf',
      'activeFilters',
      'activeNowFilters',
      'activeIdeasFilters',
      'passes',
      'filter',
      'countByState',
      'ideaPasses',
      'filterIdeas',
      'countIdeasByState',
      // state.ts
      'isFieldName',
      'fromSaved',
      'toSaved',
      'receive',
      'selectTab',
      'collapseAll',
      'toggleCard',
      'toggleMenu',
      'togglePhase',
      'toggleGroup',
      'toggleNowSection',
      'toggleIdeasSection',
      'toggleChip',
      'toggleAdvanced',
      'setView',
      'clearFilters',
      'showMore',
      'setField',
      'goToTask',
      'goToIdeaPlan',
      // saved.ts
      'SAVED_VERSION',
      'readSaved',
      'isGroup',
      'isIdeaState',
      'isTab',
      // badge.ts, duration.ts, error.ts, footer.ts, click.ts, types.ts
      'decideBadge',
      'badgeLabel',
      'CARD_BADGES',
      'minutesBetween',
      'since',
      'readableDate',
      'shortDuration',
      'minutesText',
      'errorText',
      'environmentView',
      'clickOf',
      'TABS',
      // tabs.ts
      'tabCounters',
      'tabLabels',
      // layout.ts
      'PER_PAGE',
      'DONE_BLOCK',
      'ABANDONED_BLOCK',
      'pageKey',
      'phaseDone',
      'GIVE_UP_GROUPS',
      'openPhasesByDefault',
      'STATE_ORDER',
      'groupsKey',
      'openGroupsByDefault',
      'pathToTask',
      'nowKey',
      'nowSectionsByDefault',
      'IDEAS_KEY',
      'ideaPlan',
      'ideasSectionsByDefault',
      // confirmation-model.ts
      'isConfirmationReply',
      'confirmationTitle',
      'replyOf',
      // prompts.ts
      'PLUGIN_NAMES',
      'pluginForLanguage',
      'skillPrefix',
      'skillPrompt',
      'skillCommand',
      'languagePrompt',
      'openPlanPrompt',
      'SCREEN_TOOLS',
      'screenPrompt',
      'screenMarkDonePrompt',
      'inboxAnswerCommand',
      'inboxAnswerPrompt',
      // inbox.ts
      'ownerInboxView',
      'inboxSummaryText',
      'checklistProgressLabel',
      // run-view.ts
      'runJournalReviewView',
    ];
    expect(runtime.filter((name) => model[name] === undefined)).toEqual([]);
    expect(
      ['highlight', 'render', 'renderInput', 'bindPanel', 'bindConfirmation', 'confirmationHtml'].filter((name) => name in model),
    ).toEqual([]);
  });
});
