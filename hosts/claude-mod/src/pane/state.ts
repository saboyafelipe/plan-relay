// The PanelState of each pane, by the `requestId` its render carries, moved by the transitions of
// @plan-relay/panel/model. A change asks the surface to draw again through `invalidate` ($.ui.invalidate('ui.render')),
// once per change. The UI choices (tab, open cards and phases, filters) outlive the session in the plugin's store, as
// `toSaved` gives them without the last reading: the pane reads the plans again when it opens.
//
// The Inbox tab is this mod's, not the panel's: the panel's tab list stays as the VS Code webview draws it, and the mod
// keeps apart whether its own tab is the one shown, saved beside the panel's choices as `inbox: true`.
import {
  fromSaved,
  readSaved,
  receive,
  selectTab,
  TABS,
  toSaved,
  type PanelState,
  type Saved,
  type StatusMessage,
  type Tab,
} from '@plan-relay/panel/model';
import type { InboxMessage } from '../data/inbox';
import type { RunMessage } from '../data/run';

/** The key of the saved state in `$.store`. */
export const STORE_KEY = 'panel';

/** The mod's own tab, before the panel's. */
export const INBOX_TAB = 'inbox';

export type ModTab = typeof INBOX_TAB | Tab;

/** The pane's tabs, in row order: the inbox first, then the panel's. */
export const MOD_TABS: readonly ModTab[] = [INBOX_TAB, ...TABS];

/** What is saved: the panel's choices, and the inbox tab when it is the one shown. */
export type ModSaved = Saved & { inbox?: true };

/** The inbox part of a pane: whether its tab is shown, and the inbox of the last reading. */
export interface InboxPane {
  active: boolean;
  message: InboxMessage | undefined;
}

export interface PaneStatesDeps {
  /** Draws the pane again. */
  invalidate: () => void;
  /** Saves the UI choices. */
  persist: (saved: ModSaved) => void;
}

/** What is saved: everything `toSaved` keeps but the last reading, which is read again on open. */
export function savedOf(s: PanelState): Saved {
  const { last: _last, ...saved } = toSaved(s);
  return saved;
}

export class PaneStates {
  private readonly deps: PaneStatesDeps;
  private readonly states = new Map<string, PanelState>();
  private readonly inboxTabs = new Map<string, boolean>();
  private saved: Saved = readSaved(undefined);
  private inboxSaved = false;
  private last: StatusMessage | undefined;
  private lastInbox: InboxMessage | undefined;
  private lastRuns: RunMessage = new Map();
  private loading = false;

  constructor(deps: PaneStatesDeps) {
    this.deps = deps;
  }

  /** The state of the pane `id`; a pane not seen yet starts from the saved choices and the last reading. */
  of(id: string): PanelState {
    let s = this.states.get(id);
    if (!s) {
      s = this.fresh();
      this.states.set(id, s);
      this.inboxTabs.set(id, this.inboxSaved);
    }
    return s;
  }

  /** The inbox part of the pane `id`; a pane not seen yet starts from the saved choice and the last reading. */
  inboxOf(id: string): InboxPane {
    this.of(id);
    return { active: this.inboxTabs.get(id) === true, message: this.lastInbox };
  }

  /** The reviews of each plan's last run, from the last reading; none before the first one. */
  runsOf(): RunMessage {
    return this.lastRuns;
  }

  /** The panes known, by id. */
  ids(): string[] {
    return [...this.states.keys()];
  }

  /** What the store held: the UI choices of every pane come from it, the reading stays. Nothing held, nothing changes. */
  restore(raw: unknown): void {
    if (raw === undefined) return;
    this.saved = readSaved(raw);
    this.inboxSaved = typeof raw === 'object' && raw !== null && (raw as { inbox?: unknown }).inbox === true;
    for (const id of this.states.keys()) {
      this.states.set(id, this.fresh());
      this.inboxTabs.set(id, this.inboxSaved);
    }
    if (this.states.size > 0) this.deps.invalidate();
  }

  /** A reading arrived: every pane receives it, its inbox and its run reviews, the read is over, and the panes draw again once. */
  status(message: StatusMessage, inbox?: InboxMessage, runs?: RunMessage): void {
    this.last = message;
    this.lastInbox = inbox;
    this.lastRuns = runs ?? new Map();
    this.loading = false;
    for (const [id, s] of this.states) this.states.set(id, receive(receive(s, message), { type: 'loading', active: false }));
    this.deps.invalidate();
  }

  /** A read started or ended without a reading; draws again only when asked (the button), so a read draws once. */
  setLoading(active: boolean, redraw: boolean): void {
    this.loading = active;
    for (const [id, s] of this.states) this.states.set(id, receive(s, { type: 'loading', active }));
    if (redraw) this.deps.invalidate();
  }

  /** The inbox tab shows the mod's inbox over the panel's state, which stays as it was; a panel tab leaves it. */
  selectTab(id: string, tab: ModTab): void {
    this.of(id);
    this.inboxTabs.set(id, tab === INBOX_TAB);
    if (tab === INBOX_TAB) this.change(id, (s) => s);
    else this.change(id, (s) => selectTab(s, tab));
  }

  /** The pane closed: its state goes; the saved choices stay for the next one. */
  forget(id: string): void {
    this.states.delete(id);
    this.inboxTabs.delete(id);
  }

  /** Moves the pane `id` by a transition of the panel's state, saves its UI choices and draws again once. */
  change(id: string, transition: (s: PanelState) => PanelState): void {
    const next = transition(this.of(id));
    this.states.set(id, next);
    this.saved = savedOf(next);
    this.inboxSaved = this.inboxTabs.get(id) === true;
    this.deps.persist(this.inboxSaved ? { ...this.saved, inbox: true } : this.saved);
    this.deps.invalidate();
  }

  private fresh(): PanelState {
    const s = fromSaved(this.saved);
    const withLast = this.last ? receive(s, this.last) : s;
    return { ...withLast, loading: this.loading };
  }
}
