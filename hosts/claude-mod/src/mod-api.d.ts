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

/** A color of the person's theme: the only colors this mod draws with, so the contrast is the theme's. */
export type ThemeKey =
  | 'text'
  | 'inverseText'
  | 'inactive'
  | 'subtle'
  | 'suggestion'
  | 'remember'
  | 'success'
  | 'error'
  | 'warning'
  | 'merged'
  | 'claude'
  | 'permission'
  | 'planMode'
  | 'autoAccept'
  | 'promptBorder'
  | 'bashBorder'
  | 'ide'
  | 'diffAdded'
  | 'diffRemoved'
  | 'diffAddedDimmed'
  | 'diffRemovedDimmed'
  | 'diffAddedWord'
  | 'diffRemovedWord';

/** A theme key, or a raw color (`#8881`) a surface draws as written; the terminal maps it to its palette. */
export type Color = ThemeKey | (string & {});

/** A spacing: character cells, or a step a graphical surface maps to its own measure (the terminal, to cells). */
export type Space = number | 'xs' | 'sm' | 'md' | 'lg' | 'xl';

/** What a hover restyles on a Box, applied by the surface with no hook run; nothing lights without a pointer. */
export interface BoxHoverProps {
  /** A hover group of this plugin's: every element with the same scope lights together, no keyed Box needed. */
  scope?: string;
  backgroundColor?: Color;
  borderDimColor?: boolean;
  /** `flex` on a Box drawn `display: 'none'` reveals it under the pointer. */
  display?: 'flex';
}

export interface BoxProps {
  /** Also makes the Box a hover scope for the `hover` of everything beneath it. */
  key?: string;
  flexDirection?: 'row' | 'column' | 'row-reverse' | 'column-reverse';
  flexWrap?: 'nowrap' | 'wrap' | 'wrap-reverse';
  flexGrow?: number;
  flexShrink?: number;
  alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  justifyContent?: 'flex-start' | 'center' | 'flex-end' | 'space-between' | 'space-around' | 'space-evenly';
  /** A graphical surface puts `xs` between the Buttons of a row with no gap; the terminal draws what is written. */
  gap?: Space;
  columnGap?: Space;
  rowGap?: Space;
  /** Cells, or a percentage of the parent (`'100%'`). */
  width?: number | string;
  minWidth?: number | string;
  height?: number | string;
  marginTop?: Space;
  padding?: Space;
  paddingX?: Space;
  paddingLeft?: Space;
  borderStyle?: string;
  borderColor?: Color;
  borderDimColor?: boolean;
  backgroundColor?: Color;
  display?: 'flex' | 'none';
  /** Every surface draws it on hover; the terminal only where it has a pointer. */
  hover?: BoxHoverProps;
  /** `scroll` keeps a table's rows lined up and scrolls sideways; the terminal and VS Code cut each Text at the edge. */
  overflowX?: 'visible' | 'scroll';
}

/** What a hover restyles on a Text or a Button's label; refused outside a keyed Box unless it names a `scope`. */
export interface TextHoverProps {
  scope?: string;
  color?: Color;
  backgroundColor?: Color;
  dimColor?: boolean;
  bold?: boolean;
  underline?: boolean;
}

export interface TextProps {
  key?: string;
  /** @deprecated Read as `weight: 'semibold'`; use `weight`. */
  bold?: boolean;
  /** On the terminal, the theme's dim color. */
  dimColor?: boolean;
  color?: Color;
  backgroundColor?: Color;
  /** Each surface maps the step to its own sizes; the terminal has one size and ignores it. */
  size?: 'caption' | 'footnote' | 'body' | 'heading' | 'title';
  /** The nearest weight the surface has; the terminal draws `semibold` and `bold` as bold. */
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  /** The surface's monospaced face; the terminal already is and ignores it. */
  mono?: boolean;
  /** Digits of one width, for a column of numbers; the terminal's already are. */
  tabular?: boolean;
  /** The Desktop and VS Code always cut at the end; `clip` leaves no ellipsis, though the terminal draws one. */
  wrap?: 'wrap' | 'end' | 'middle' | 'truncate' | 'truncate-start' | 'truncate-middle' | 'truncate-end' | 'clip';
  /** The most rows drawn, a whole number from 1, the last ending in an ellipsis. */
  maxLines?: number;
  /** Every surface draws it on hover; the terminal only where it has a pointer. */
  hover?: TextHoverProps;
}

/** What a Button's `onPress` receives: the surface the press came from. */
export interface UiPressArgument {
  surface: Surface;
}

export interface ButtonProps {
  /** The element's address; give every Button its own, a surface finds it again by it after a redraw. */
  key?: string;
  /**
   * The text drawn on the button, and its accessible name on the Desktop. With children (strings and Text, or a Box that
   * makes the Button a card), the children are drawn in its place and the label only names the control.
   */
  label?: string;
  /** Dim at rest, full strength under the pointer or the focus. */
  dimColor?: boolean;
  /** The terminal draws a primary in the accent color, the Desktop its primary button; `plain` wins. */
  variant?: 'primary' | 'secondary';
  /** No chrome: on the terminal, `1: label` or the label alone; the Desktop draws it as text, with no pill. */
  plain?: true;
  /** One digit, lowercase letter or ASCII punctuation mark that presses it while the plugin's site holds the focus. */
  hotkey?: string;
  /** The Button that closes its site: the Desktop draws its own close control at the edge; the terminal ignores it. */
  role?: 'dismiss';
  autoFocus?: true;
  /** Label styles while its keyed Box or `scope` is hovered; under the pointer itself the terminal inverts the button. */
  hover?: TextHoverProps;
  /** A returned promise is waited for by the press. */
  onPress: (e: UiPressArgument) => void | Promise<unknown>;
}

/** A link pressed in a Markdown: its target as the markdown wrote it. */
export interface PressedLink {
  href: string;
}

export interface MarkdownProps {
  /** Required with `onLinkPress`: the address of the presses. */
  key?: string;
  /** Drawn as each surface draws an answer's text; a link that is not `https:`, `http:` or `file:` draws as text. */
  text: string;
  dimColor?: boolean;
  /** Makes the links the plugin's to answer; a returned promise is waited for. */
  onLinkPress?: (link: PressedLink, e: UiPressArgument) => void | Promise<unknown>;
  /** Which links a press belongs to, by `href` as written; absent, every link. */
  pressableLinks?: readonly string[];
}

export interface ProgressProps {
  /** Not blank: drawn and read out. */
  label: string;
  /** From 0 to `max`; absent, the work is running with no known end: a spinner in the terminal's pane, `Running…` on the Desktop. */
  value?: number;
  max?: number;
  /** The figure as a person reads it (`2 of 5`); absent, the surface's own percent. */
  valueText?: string;
  color?: Color;
}

export interface SvgProps {
  /** The SVG document, at most 131 072 characters. */
  source: string;
  /** Required: a surface that cannot draw the element draws nothing else of it. */
  alt: string;
  /** CSS pixels. */
  width?: number;
  height?: number;
  /** A sandboxed frame where hover and tooltips work on the Desktop; VS Code always draws an image. */
  isInteractive?: boolean;
}

export interface InputProps {
  key: string;
  label?: string;
  placeholder?: string;
  /** The text the field holds when drawn; the person's typing replaces it until the next draw. */
  value?: string;
  autoFocus?: true;
  /** Runs on every change of the text, with the whole text. */
  onInput?: (value: string) => void;
  /** Runs on Enter; required by the surface. */
  onSubmit: (value: string) => void;
}

export interface SelectOption {
  value: string;
  label?: string;
}

export interface SelectProps {
  key: string;
  label?: string;
  /** At least one, values unique. */
  options: readonly SelectOption[];
  value?: string;
  autoFocus?: true;
  onSelect: (value: string) => void;
}

/** The elements every surface carries that this mod draws with: the terminal's table. */
export interface Elements {
  Box: ElementConstructor<BoxProps>;
  Text: ElementConstructor<TextProps>;
  Button: ElementConstructor<ButtonProps>;
  Input: ElementConstructor<InputProps>;
  Select: ElementConstructor<SelectProps>;
  Markdown: ElementConstructor<MarkdownProps>;
  Progress: ElementConstructor<ProgressProps>;
}

/** The table of a graphical surface: the common one and `Svg`, which only the terminal lacks. */
export interface GraphicElements extends Elements {
  Svg: ElementConstructor<SvgProps>;
}

/** The elements `$.ui.resolve` hands back on each surface, so the code knows where `Svg` exists. */
export interface ElementsBySurface {
  terminal: Elements;
  desktop: GraphicElements;
  vscode: GraphicElements;
  mobile: GraphicElements;
}

/** One entry of `$.fs.list`, the entry itself: a symbolic link is `other`, and `mtimeMs` is 0 for all but a file. */
export interface FsEntry {
  name: string;
  kind: 'file' | 'dir' | 'other';
  size: number;
  mtimeMs: number;
  isLink: boolean;
}

/** A pending timer of `$.clock.after` or `$.clock.every`. */
export interface Timer {
  cancel: () => void;
}

export type TimerCall = (ms: number, fn: () => void) => Timer;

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

/**
 * `$.command.run`'s input: the command's name without its slash (`plan-relay:plan`), and everything after it as the
 * person would type it (left out, none).
 */
export interface CommandRunArgs {
  command: string;
  args?: string;
}

/**
 * `$.prompt.submit`'s input: the prompt's text, sent to the model as the person's next message once the session is idle.
 * Not empty, and never starting with a slash (a command runs through `$.command.run`).
 */
export interface PromptSubmitArgs {
  text: string;
}

/** What `$.prompt.submit` settles with: `drop` names why a `prompt.submit` hook dropped the prompt. */
export interface PromptSubmitResult {
  drop?: string;
}

/** `$.ui.copy`'s input: the text, and the surface to copy on (the press's). */
export interface UiCopyArgs {
  text: string;
  surface?: Surface;
}

/** `$.ui.copy`'s answer: whether the text reached a clipboard, else why not. */
export type UiCopyResult = { isCopied: true } | { isCopied: false; reason: string };

/** `$.process.run`'s options: the working directory (the session's when left out) and the timeout (30 s when left out). */
export interface ProcessRunInit {
  cwd?: string;
  timeoutMs?: number;
}

/** What `$.process.run` resolves with once the child exited, whatever its exit code. */
export interface ProcessRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CommandSpec {
  name: string;
  description: string;
}

/** `$`, the API a hook receives: only the calls this mod makes. */
export interface Dollar {
  ui: {
    open: (pane: PaneOpenArgs) => Promise<UiOpenResult>;
    resolve: <S extends Surface>(e: { surface: S }) => ElementsBySurface[S];
    log: (text: string, options?: UiLogOptions) => void;
    /** Draws the plugin's `ui.render` instances again; ten a second at most, sooner calls fold. */
    invalidate: (event: 'ui.render') => void;
    copy: (args: UiCopyArgs) => Promise<UiCopyResult>;
  };
  command: {
    register: (command: CommandSpec) => Promise<unknown>;
    /**
     * Runs a slash command in the current session as if the person typed `/command args`, once the session is idle; the
     * way in for a plugin's command, since `$.prompt.submit` refuses a text that starts with a slash.
     */
    run: (input: CommandRunArgs) => Promise<CommandRunResult>;
  };
  prompt: {
    /**
     * Queues the text as a prompt of the current session, run once the session is idle; rejects an empty text or one
     * that starts with a slash, and settles only when the prompt is taken, so a press handler must not wait for it.
     */
    submit: (input: PromptSubmitArgs) => Promise<PromptSubmitResult>;
  };
  process: {
    /**
     * Runs a command by its argument vector, no shell, and resolves once it exits, any exit code; rejects only when it
     * cannot start or outlives the timeout.
     */
    run: (argv: readonly string[], init?: ProcessRunInit) => Promise<ProcessRunResult>;
  };
  fs: {
    exists: (path: string) => Promise<boolean>;
    /** The file's text; rejects when it is missing. */
    read: (path: string) => Promise<string>;
    /** A directory's entries, not recursive. */
    list: (path?: string) => Promise<FsEntry[]>;
  };
  clock: {
    now: () => Promise<number>;
    after: TimerCall;
    every: TimerCall;
  };
  session: {
    /** The session's project root, absolute. */
    root: () => Promise<string>;
  };
  /** The plugin's own key-value store, kept between sessions; values are JSON data. */
  store: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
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

/**
 * The band directly above the prompt input: asked once per plugin, `e.plugin` naming it. A hook draws its plugin's
 * row or passes with `next(e)`; a survey holds the band while `hasSurvey` is true, and a hook yields to it.
 */
export interface AbovePromptRenderInput {
  surface: Surface;
  component: 'AbovePrompt';
  requestId: string;
  plugin?: string;
  viewport?: Viewport;
  props: { hasSurvey: boolean; isCollapsed: boolean; isWorking: boolean };
}

/** A tool call: the tool's name and id, and its arguments spread beside them (`file_path`, `command`…). */
export interface ToolCallInput {
  tool: string;
  tool_use_id: string;
  [argument: string]: unknown;
}

/** The end of a turn; this mod reads none of its fields. */
export type TurnCompleteInput = object;

/** A pane closing: the id `$.ui.open` named it. */
export interface PaneCloseInput {
  id: string;
  origin: { kind: 'plugin' | 'person' | 'unload' };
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
  (
    event: 'ui.render',
    matcher: { component: 'AbovePrompt' },
    hook: Hook<AbovePromptRenderInput, RenderElement | null>,
  ): Registration<AbovePromptRenderInput, RenderElement | null>;
  (event: 'ui.close', hook: Hook<PaneCloseInput, unknown>): unknown;
  (event: 'tool.call', hook: Hook<ToolCallInput, unknown>): unknown;
  (event: 'turn.complete', hook: Hook<TurnCompleteInput, unknown>): unknown;
}
