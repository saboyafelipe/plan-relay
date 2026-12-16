// The PanelState of each pane, by the `requestId` its render carries, moved by the transitions of
// @plan-relay/panel/model. A change asks the surface to draw again through `invalidate` ($.ui.invalidate('ui.render')),
// once per change. The UI choices (tab, open cards and phases) outlive the session in the plugin's store, as `toSaved`
// gives them without the last reading: the pane reads the plans again when it opens. The filters last only the session.
//
// An older store may hold `inbox: true`, from when the Inbox was a tab of the pane; it restores as the Now tab, which
// shows what waits on the owner now, and a save never writes it again.
import {
  fromSaved,
  readSaved,
  receive,
  selectTab,
  toSaved,
  type PanelState,
  type Saved,
  type StatusMessage,
  type Tab,
} from '@plan-relay/panel/model';
import type { InboxMessage } from '../data/inbox';
import type { RunMessage } from '../data/run';
import { OpenTasks } from './detail';
import { OpenIdeas } from './idea-detail';

/** The key of the saved state in `$.store`. */
export const STORE_KEY = 'panel';

export interface PaneStatesDeps {
  /** Draws the pane again. */
  invalidate: () => void;
  /** Saves the UI choices. */
  persist: (saved: Saved) => void;
}

/** What is saved: everything `toSaved` keeps but the last reading, which is read again on open. */
export function savedOf(s: PanelState): Saved {
  const { last: _last, ...saved } = toSaved(s);
  return saved;
}

/**
 * What the store held, without the filters, the grouping and the open filter panel. The store is the plugin's, the same for
 * every project, so a filter chosen in one project would open the next one filtered, hiding tasks with nothing chosen
 * there. The open cards and phases stay: they are keyed by the plan's absolute folder.
 */
function withoutFilters(saved: Saved): Saved {
  const initial = readSaved(undefined);
  return { ...saved, filters: initial.filters, view: initial.view, advanced: initial.advanced };
}

export class PaneStates {
  private readonly deps: PaneStatesDeps;
  private readonly states = new Map<string, PanelState>();
  private saved: Saved = readSaved(undefined);
  private last: StatusMessage | undefined;
  private lastInbox: InboxMessage | undefined;
  private lastRuns: RunMessage = new Map();
  private loading = false;
  private readonly open = new Map<string, OpenTasks>();
  private readonly openIdeas = new Map<string, OpenIdeas>();

  constructor(deps: PaneStatesDeps) {
    this.deps = deps;
  }

  /** The task details open in the pane `id`: the pane's own, never saved, and never in the PanelState the VS Code panel shares. */
  details(id: string): OpenTasks {
    let d = this.open.get(id);
    if (!d) {
      d = new OpenTasks(() => this.deps.invalidate());
      this.open.set(id, d);
    }
    return d;
  }

  /** The idea details open in the pane `id`: the pane's own, never saved, and never in the PanelState the VS Code panel shares. */
  ideaDetails(id: string): OpenIdeas {
    let d = this.openIdeas.get(id);
    if (!d) {
      d = new OpenIdeas(() => this.deps.invalidate());
      this.openIdeas.set(id, d);
    }
    return d;
  }

  /** The state of the pane `id`; a pane not seen yet starts from the saved choices and the last reading. */
  of(id: string): PanelState {
    let s = this.states.get(id);
    if (!s) {
      s = this.fresh();
      this.states.set(id, s);
    }
    return s;
  }

  /** The inbox of the last reading, which every pane shows alike; none before the first one. */
  inboxRead(): InboxMessage | undefined {
    return this.lastInbox;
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
    const saved = withoutFilters(readSaved(raw));
    const inboxTab = typeof raw === 'object' && raw !== null && (raw as { inbox?: unknown }).inbox === true;
    this.saved = inboxTab ? savedOf(selectTab(fromSaved(saved), 'now')) : saved;
    for (const id of this.states.keys()) this.states.set(id, this.fresh());
    if (this.states.size > 0) this.deps.invalidate();
  }

  /** A reading arrived: every pane receives it, its inbox and its run reviews, the read is over, and the panes draw again once. */
  status(message: StatusMessage, inbox?: InboxMessage, runs?: RunMessage): void {
    this.last = message;
    this.lastInbox = inbox;
    this.lastRuns = runs ?? new Map();
    this.loading = false;
    for (const [id, s] of this.states) this.states.set(id, receive(receive(s, message), { type: 'loading', active: false }));
    // A task that left the reading leaves the open details.
    for (const d of this.open.values()) d.keep(message.plans);
    // An idea that left the reading leaves the open details.
    for (const d of this.openIdeas.values()) d.keep(message.ideas?.items ?? []);
    this.deps.invalidate();
  }

  /** A read started or ended without a reading; draws again only when asked (the button), so a read draws once. */
  setLoading(active: boolean, redraw: boolean): void {
    this.loading = active;
    for (const [id, s] of this.states) this.states.set(id, receive(s, { type: 'loading', active }));
    if (redraw) this.deps.invalidate();
  }

  /** Shows the panel's tab `tab` in the pane `id`. */
  selectTab(id: string, tab: Tab): void {
    this.change(id, (s) => selectTab(s, tab));
  }

  /** The pane closed: its state goes; the saved choices stay for the next one. */
  forget(id: string): void {
    this.states.delete(id);
    this.open.delete(id);
    this.openIdeas.delete(id);
  }

  /** Moves the pane `id` by a transition of the panel's state, saves its UI choices and draws again once. */
  change(id: string, transition: (s: PanelState) => PanelState): void {
    const next = transition(this.of(id));
    this.states.set(id, next);
    this.saved = savedOf(next);
    this.deps.persist(this.saved);
    this.deps.invalidate();
  }

  private fresh(): PanelState {
    const s = fromSaved(this.saved);
    const withLast = this.last ? receive(s, this.last) : s;
    return { ...withLast, loading: this.loading };
  }
}
