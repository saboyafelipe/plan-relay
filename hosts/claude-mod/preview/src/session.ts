// The pane without Claude Code: the mod's own hooks (registerPane) driven by a `$` of the preview. The plans come from a
// read-only file system the host gives; the store lives in memory; the calls that would reach the agent, a process or
// the clipboard are only recorded, and wait for the page to answer them (taken, dropped, refused), so every state an
// action draws can be seen. A press, a text, an Enter, a choice or a key on the page reaches the handler of the element
// with that `key` in the tree last drawn, as a surface's press does.
//
// No Node and no DOM: the host gives the files and the clock, so the tests run it in memory and the server over disk.
import { stringsFor, type Strings } from '@plan-relay/i18n';
import type { ModFs } from '../../src/data/files';
import type {
  CommandRunArgs,
  CommandRunResult,
  Dollar,
  On,
  PaneRenderInput,
  ProcessRunResult,
  PromptSubmitResult,
  RenderChildren,
  Surface,
} from '../../src/mod-api';
import { PANE_ID, registerPane } from '../../src/register';
import { piecesScreen } from '../../src/testing/pieces-screen';
import { renderPane, type TreeNode } from './render';
import type { Theme } from './theme';

/** A screen the preview draws besides the pane: `pieces`, each piece of the pane in its states. */
export type Screen = 'pieces';

/** What the preview is drawn for: the surface, the pane's width in cells, the theme and, left out, the pane itself. */
export interface View {
  surface: Surface;
  columns: number;
  theme: Theme;
  screen?: Screen;
}

/** What the session needs from its host: the plans' files (read-only), the folder they are read from, and a clock. */
export interface PreviewHost {
  fs: ModFs;
  /** The folder that stands for the session's root, absolute. */
  root: string;
  clock: Dollar['clock'];
  /** The language of the pane's texts; English when left out. */
  language?: string | undefined;
}

/** The kinds of call the preview records instead of making. */
export type CallKind = 'command.run' | 'prompt.submit' | 'process.run' | 'ui.copy';

/** How the page answers a pending call: the good end or the bad one. */
export type Outcome = 'ok' | 'fail';

/** A recorded call: what was asked, and how it was answered. */
export interface Call {
  readonly id: number;
  readonly kind: CallKind;
  /** The call as a person reads it: the command, the prompt, the argument vector, the text copied. */
  readonly text: string;
  /** Undefined while the call waits for the page. */
  answer: string | undefined;
}

/** The words of each outcome, per kind: what the page's buttons say and the record keeps. */
export const OUTCOMES: Readonly<Record<CallKind, Readonly<Record<Outcome, string>>>> = {
  'command.run': { ok: 'ran', fail: 'refused' },
  'prompt.submit': { ok: 'taken', fail: 'dropped' },
  'process.run': { ok: 'exit 0', fail: 'exit 1' },
  // Answered at once: the preview has a clipboard of its own to say yes with.
  'ui.copy': { ok: 'copied', fail: 'not copied' },
};

/** What the page sends: a gesture on an element of the tree, an answer to a recorded call. */
export type PageEvent =
  | { kind: 'press'; key: string }
  | { kind: 'input'; key: string; value: string }
  | { kind: 'submit'; key: string; value: string }
  | { kind: 'select'; key: string; value: string }
  | { kind: 'link'; key: string; href: string }
  | { kind: 'hotkey'; char: string }
  | { kind: 'answer'; call: number; outcome: Outcome };

/** Rows a viewport has; the pane reads only the columns. */
const ROWS = 40;

const NOT_IN_PREVIEW = 'not run in the preview';

/** The rest of the render chain, which the pane never reaches: nothing else draws in the preview. */
const NO_NEXT = Promise.resolve.bind(Promise, undefined);

function flat(children: RenderChildren | undefined): (TreeNode | string)[] {
  if (children === undefined) return [];
  if (typeof children === 'string') return [children];
  if (Array.isArray(children)) return (children as readonly RenderChildren[]).flatMap(flat);
  return [children as TreeNode];
}

function element(type: string) {
  return (input: object & { children?: RenderChildren }): TreeNode => {
    const { children, ...props } = input;
    return { type, props, children: flat(children) };
  };
}

/** The elements a surface hands the render: plain data, and no `Svg` on the terminal, as the engine's table. */
function elementsOf(surface: Surface) {
  const common = {
    Box: element('Box'),
    Text: element('Text'),
    Button: element('Button'),
    Input: element('Input'),
    Select: element('Select'),
    Markdown: element('Markdown'),
    Progress: element('Progress'),
  };
  return surface === 'terminal' ? common : { ...common, Svg: element('Svg') };
}

function nodes(tree: TreeNode): TreeNode[] {
  const out: TreeNode[] = [tree];
  for (const child of tree.children) if (typeof child !== 'string') out.push(...nodes(child));
  return out;
}

type Pending = { call: Call; resolve: (value: unknown) => void; reject: (error: Error) => void };

type RenderHook = ($: Dollar, e: PaneRenderInput, next: (e: PaneRenderInput) => Promise<unknown>) => unknown;

/** The `on` of the preview: keeps the pane's render hook; the others, the band's render included, are never fired. */
function hookOn(keep: (hook: RenderHook) => void): On {
  const on = (event: string, ...rest: unknown[]) => {
    const hook = rest.pop();
    if (event === 'ui.render' && (rest[0] as { component?: string } | undefined)?.component === 'Pane') keep(hook as RenderHook);
    return { catch: () => undefined };
  };
  return on;
}

export class PreviewSession {
  private readonly host: PreviewHost;
  private readonly strings: Strings;
  private readonly store = new Map<string, unknown>();
  private readonly pending = new Map<number, Pending>();
  private readonly recorded: Call[] = [];
  private readonly debugLines: string[] = [];
  private readonly renderHook: RenderHook;
  private lastTree: TreeNode | undefined;
  private lastSurface: Surface = 'desktop';
  private redraws = 0;

  constructor(host: PreviewHost) {
    this.host = host;
    this.strings = stringsFor(host.language);
    const kept: { hook?: RenderHook } = {};
    registerPane(
      hookOn((hook) => {
        kept.hook = hook;
      }),
      this.strings,
    );
    // registerPane always hooks the render (register.test.ts).
    this.renderHook = kept.hook as RenderHook;
  }

  /** Moves on each time the pane asks to be drawn again: the page draws again when it changed. */
  get version(): number {
    return this.redraws;
  }

  /** The calls recorded so far, oldest first. */
  get calls(): readonly Call[] {
    return this.recorded;
  }

  /** The pane's debug log (`$.ui.log`), oldest first. */
  get logs(): readonly string[] {
    return this.debugLines;
  }

  /** Draws the pane, or the screen the view names, and keeps the tree, whose handlers the next event reaches. */
  tree(view: View): TreeNode {
    if (view.screen === 'pieces') {
      // A fixed tree: a press only says which Button it reached, in the debug log.
      const drawn = piecesScreen(elementsOf(view.surface), (key) => this.log(`pressed ${key}`)) as TreeNode;
      this.lastTree = drawn;
      this.lastSurface = view.surface;
      return drawn;
    }
    const e: PaneRenderInput = {
      surface: view.surface,
      component: 'Pane',
      requestId: PANE_ID,
      viewport: { columns: view.columns, rows: ROWS },
      props: undefined,
    };
    // The pane's own render, which always draws for its id and so never calls the chain's next.
    const drawn = this.renderHook(this.dollar(), e, NO_NEXT) as TreeNode;
    this.lastTree = drawn;
    this.lastSurface = view.surface;
    return drawn;
  }

  /** The pane as HTML for a view. */
  html(view: View): string {
    return renderPane(this.tree(view), view.surface, view.theme);
  }

  /** Hands an event of the page to the tree last drawn, or answers a call; false when nothing took it. */
  dispatch(event: PageEvent): boolean {
    if (event.kind === 'answer') return this.answer(event.call, event.outcome);
    const target = this.target(event);
    if (!target) return false;
    const props = target.props as Record<string, unknown>;
    const press = { surface: this.lastSurface };
    const call = (name: string, ...args: unknown[]): boolean => {
      const handler = props[name];
      if (typeof handler !== 'function') return false;
      const result: unknown = (handler as (...a: unknown[]) => unknown)(...args);
      if (result instanceof Promise) result.catch((error: unknown) => this.log(`${name}: ${String(error)}`));
      return true;
    };
    switch (event.kind) {
      case 'press':
      case 'hotkey':
        return call('onPress', press);
      case 'input':
        return call('onInput', event.value);
      case 'submit':
        return call('onSubmit', event.value);
      case 'select':
        return call('onSelect', event.value);
      case 'link':
        return call('onLinkPress', { href: event.href }, press);
    }
  }

  /** The element an event aims at: by key and type, or the Button whose hotkey is the key pressed. */
  private target(event: Exclude<PageEvent, { kind: 'answer' }>): TreeNode | undefined {
    if (!this.lastTree) return undefined;
    const all = nodes(this.lastTree);
    if (event.kind === 'hotkey') return all.find((n) => n.type === 'Button' && n.props.hotkey === event.char);
    const type = { press: 'Button', input: 'Input', submit: 'Input', select: 'Select', link: 'Markdown' }[event.kind];
    return all.find((n) => n.type === type && n.props.key === event.key);
  }

  private answer(id: number, outcome: Outcome): boolean {
    const waiting = this.pending.get(id);
    if (!waiting) return false;
    this.pending.delete(id);
    const { call, resolve, reject } = waiting;
    call.answer = OUTCOMES[call.kind][outcome];
    switch (call.kind) {
      case 'command.run':
        if (outcome === 'ok') resolve({} satisfies CommandRunResult);
        else reject(new Error(`${call.answer} in the preview`));
        break;
      case 'prompt.submit':
        resolve((outcome === 'ok' ? {} : { drop: `${call.answer} in the preview` }) satisfies PromptSubmitResult);
        break;
      default:
        resolve(
          (outcome === 'ok'
            ? { exitCode: 0, stdout: '', stderr: '' }
            : { exitCode: 1, stdout: '', stderr: `${NOT_IN_PREVIEW}: ${call.answer}` }) satisfies ProcessRunResult,
        );
    }
    this.redraw();
    return true;
  }

  private record<T>(kind: CallKind, text: string): Promise<T> {
    const call: Call = { id: this.recorded.length + 1, kind, text, answer: undefined };
    this.recorded.push(call);
    this.redraw();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(call.id, { call, resolve: resolve as (value: unknown) => void, reject });
    });
  }

  private redraw(): void {
    this.redraws++;
  }

  private log(text: string): void {
    this.debugLines.push(text);
  }

  /** The `$` a render of the mod receives: what register.ts calls, over the host's files and clock and the records. */
  dollar(): Dollar {
    const { fs, clock, root } = this.host;
    const command = (input: CommandRunArgs) => `/${input.command}${input.args ? ` ${input.args}` : ''}`;
    return {
      ui: {
        open: () => Promise.resolve({ isPlaced: true }),
        resolve: (e) => elementsOf(e.surface) as never,
        log: (text) => this.log(text),
        invalidate: () => this.redraw(),
        copy: (args) => {
          this.recorded.push({ id: this.recorded.length + 1, kind: 'ui.copy', text: args.text, answer: OUTCOMES['ui.copy'].ok });
          this.redraw();
          return Promise.resolve({ isCopied: true });
        },
      },
      command: {
        register: (spec) => Promise.resolve({ command: spec.name }),
        run: (input) => this.record<CommandRunResult>('command.run', command(input)),
      },
      prompt: { submit: (input) => this.record<PromptSubmitResult>('prompt.submit', input.text) },
      process: { run: (argv) => this.record<ProcessRunResult>('process.run', argv.join(' ')) },
      fs,
      clock,
      session: { root: () => Promise.resolve(root) },
      store: {
        get: (key) => Promise.resolve(this.store.get(key)),
        set: (key, value) => {
          this.store.set(key, value);
          return Promise.resolve();
        },
      },
    };
  }
}
