// The slice of Claude Code's hooks module API that this mod uses, written by hand.
//
// A subset, never a copy: the reference is the `index.d.ts` that Claude Code writes for a plugin opened with
// `--plugin-dir` (into `.claude-plugin/types/`, ignored by git). Only the names and shapes of the API are taken from
// it. The compiler does not catch a change in the real API; `claude plugin validate --strict` and `claude plugin test`
// against the pinned Claude Code do. The minimum version is `engines["claude-code"]` in this package's package.json.

/** Where a tree is drawn. */
export type Surface = 'terminal' | 'desktop' | 'vscode' | 'mobile';

/** The size a surface draws into, in character cells. */
export interface Viewport {
  columns: number;
  rows: number;
  isFullscreen?: boolean;
}

/** A frozen plain-data element, as an element constructor returns it. */
export interface RenderElement {
  readonly type: string;
}

export type RenderNode = RenderElement | string;
export type RenderChildren = RenderNode | readonly RenderChildren[];

export interface ElementChildren {
  children?: RenderChildren;
}

export type ElementConstructor<P> = (props: P & ElementChildren) => RenderElement;

export interface BoxProps {
  key?: string;
  flexDirection?: 'row' | 'column' | 'row-reverse' | 'column-reverse';
  gap?: number;
}

export interface TextProps {
  key?: string;
  bold?: boolean;
  dimColor?: boolean;
}

/** The elements every surface carries that this mod draws with. */
export interface Elements {
  Box: ElementConstructor<BoxProps>;
  Text: ElementConstructor<TextProps>;
}

/** `$.ui.open`'s answer. */
export type UiOpenResult = { isPlaced: true } | { isPlaced: false; reason: string };

export interface PaneOpenArgs {
  id: string;
  title?: string;
  focus?: true;
  closeOnEscape?: true;
}

export interface UiLogOptions {
  to?: 'transcript' | 'debug';
}

export interface CommandSpec {
  name: string;
  description: string;
}

/** `$`, the API a hook receives: only the calls this mod makes. */
export interface Dollar {
  ui: {
    open: (pane: PaneOpenArgs) => Promise<UiOpenResult>;
    resolve: (e: { surface: Surface }) => Elements;
    log: (text: string, options?: UiLogOptions) => void;
  };
  command: {
    register: (command: CommandSpec) => Promise<unknown>;
  };
  fs: {
    exists: (path: string) => Promise<boolean>;
  };
}

export interface SessionStartInput {
  cwd: string;
  surface: Surface | null;
  isInteractive: boolean;
}

export interface SessionStartResult {
  cwd: string;
}

export interface SessionAttachInput {
  surface: Surface;
  clientId: string;
  viewport?: Viewport;
}

export interface SessionAttachResult {
  clientId: string;
}

export interface CommandRunInput {
  command: string;
  args: string;
}

export interface CommandRunResult {
  text?: string;
}

export interface PaneRenderInput {
  surface: Surface;
  component: string;
  requestId: string;
  viewport?: Viewport;
  props: unknown;
}

export type Next<I, O> = (e: I) => Promise<O>;
export type Hook<I, O> = ($: Dollar, e: I, next: Next<I, O>) => O | Promise<O>;

/**
 * What `on(...)` returns: the registration, which takes one `.catch`. Its handler runs when the hook throws or overruns
 * its budget, and its answer stands as the hook's result; without one, a failed hook is absent.
 */
export interface Registration<I, O> {
  catch: (handler: ($: Dollar, e: I, next: Next<I, O>) => O | undefined | Promise<O | undefined>) => void;
}

/** `on`, as `register` receives it: the overloads for the events this mod hooks. */
export interface On {
  (event: 'session.start', hook: Hook<SessionStartInput, SessionStartResult>): unknown;
  (event: 'session.attach', hook: Hook<SessionAttachInput, SessionAttachResult>): unknown;
  (
    event: 'command.run',
    matcher: { command: string },
    hook: Hook<CommandRunInput, CommandRunResult>,
  ): Registration<CommandRunInput, CommandRunResult>;
  (event: 'ui.render', matcher: { component: 'Pane' }, hook: Hook<PaneRenderInput, RenderElement>): unknown;
}
