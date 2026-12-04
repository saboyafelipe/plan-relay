// Reads the plans and the ideas of the session's root through the reader, in parallel, one plan's failure apart from
// the others (as the VS Code host does), and turns the reading into the panel's `StatusMessage`.
import type { Strings } from '@plan-relay/i18n';
import { ideasView, planView, type IdeaAction, type StatusMessage } from '@plan-relay/panel/model';
import {
  discover,
  discoverIdeas,
  errorMessage,
  readerError,
  readStatus,
  type DiscoveredIdea,
  type Files,
  type PlanStatus,
  type ReaderError,
} from '@plan-relay/reader';
import { readInbox, type PlanInbox } from './inbox';
import { readLatestJournal, type PlanRun } from './run';

interface Base {
  workspaceFolder: string;
  name: string;
  folder: string;
}

export type LoadedPlan = (Base & { status: PlanStatus }) | (Base & { error: ReaderError });

export interface Reading {
  plans: LoadedPlan[];
  ideas: DiscoveredIdea[];
  /** The owner inbox of each plan, in the order of `plans`; a plan in error has its error here too. */
  inbox: PlanInbox[];
  /** The newest run journal of each plan, in the order of `plans`; `null` when a plan has none or is in error. */
  runs: PlanRun[];
}

/** The idea actions this host handles; the buttons of the ideas come with their actions. */
const IDEA_ACTIONS: readonly IdeaAction[] = [];

async function loadPlans(files: Files, root: string): Promise<LoadedPlan[]> {
  const discovered = await discover(files, [root]);
  return Promise.all(
    discovered.map(async (p): Promise<LoadedPlan> => {
      const base = { workspaceFolder: p.workspaceFolder, name: p.name, folder: p.folder };
      try {
        const r = 'error' in p ? p : await readStatus(files, p.folder);
        return 'error' in r ? { ...base, error: r.error } : { ...base, status: r };
      } catch (e) {
        // The file system's message goes as an argument, untranslated.
        return { ...base, error: readerError('exception', errorMessage(e)) };
      }
    }),
  );
}

/** The plans and the ideas of `root`. Rejects only when `agent_plans/` itself cannot be read past. */
export async function readPlans(files: Files, root: string): Promise<Reading> {
  // `discoverIdeas` never rejects: an unreadable idea becomes `invalid`.
  const [plans, ideas] = await Promise.all([loadPlans(files, root), discoverIdeas(files, [root])]);
  const inbox = await Promise.all(
    plans.map(async (p): Promise<PlanInbox> => {
      const base = { name: p.name, folder: p.folder };
      return 'error' in p ? { ...base, error: p.error } : await readInbox(files, base, p.status);
    }),
  );
  // `readLatestJournal` never rejects; a plan in error has no run to read.
  const runs = await Promise.all(
    plans.map(async (p): Promise<PlanRun> => ({
      folder: p.folder,
      journal: 'error' in p ? null : await readLatestJournal(files, p.folder),
    })),
  );
  return { plans, ideas, inbox, runs };
}

function hourMinute(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** What the panel draws from a reading made at `when`. */
export function statusMessage(reading: Reading, when: Date, strings: Strings): StatusMessage {
  return {
    type: 'status',
    plans: reading.plans.map((p) => planView(p, when, strings)),
    updated: hourMinute(when),
    ideas: ideasView(reading.ideas, IDEA_ACTIONS),
  };
}
