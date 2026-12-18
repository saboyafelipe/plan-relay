// Reads the plans and the ideas of the session's root through the reader, in parallel, one plan's failure apart from
// the others (as the VS Code host does), and turns the reading into the panel's `StatusMessage`. Each plan read carries
// its timeline; the archived plans (`agent_plans/_archive/`) come apart, for History, each with only its `SUMMARY.md`.
import type { Strings } from '@plan-relay/i18n';
import { ideasView, planView, type HistoryInput, type IdeaAction, type StatusMessage } from '@plan-relay/panel/model';
import {
  discover,
  discoverIdeas,
  errorMessage,
  parseSummary,
  readerError,
  readPlanTimelineFromFiles,
  readStatus,
  summaryNarrative,
  SUMMARY_FILE,
  type DiscoveredIdea,
  type Files,
  type PlanStatus,
  type ReaderError,
  type TimelineEvent,
} from '@plan-relay/reader';
import { readInbox, type PlanInbox } from './inbox';
import { readLatestJournal, type PlanRun } from './run';

interface Base {
  workspaceFolder: string;
  name: string;
  folder: string;
}

/** A plan's status with the events of its timeline; no `timeline` when the file could not be read. */
export type LoadedStatus = PlanStatus & { timeline?: TimelineEvent[] };

export type LoadedPlan = (Base & { status: LoadedStatus }) | (Base & { error: ReaderError });

export interface Reading {
  plans: LoadedPlan[];
  ideas: DiscoveredIdea[];
  /** The owner inbox of each plan, in the order of `plans`; a plan in error has its error here too. */
  inbox: PlanInbox[];
  /** The newest run journal of each plan, in the order of `plans`; `null` when a plan has none or is in error. */
  runs: PlanRun[];
  /** The archived plans, by folder name, for History. */
  history: HistoryInput[];
}

/** The idea actions this host handles; the buttons of the ideas come with their actions. */
const IDEA_ACTIONS: readonly IdeaAction[] = [];

/** The timeline of a plan; a file that fails to read leaves it out, and the plan's status stands. */
async function timelineOf(files: Files, folder: string): Promise<TimelineEvent[] | undefined> {
  try {
    return await readPlanTimelineFromFiles(files, folder);
  } catch {
    return undefined;
  }
}

async function loadPlans(files: Files, root: string): Promise<LoadedPlan[]> {
  const discovered = await discover(files, [root]);
  return Promise.all(
    discovered.map(async (p): Promise<LoadedPlan> => {
      const base = { workspaceFolder: p.workspaceFolder, name: p.name, folder: p.folder };
      try {
        if ('error' in p) return { ...base, error: p.error };
        const [r, timeline] = await Promise.all([readStatus(files, p.folder), timelineOf(files, p.folder)]);
        if ('error' in r) return { ...base, error: r.error };
        return { ...base, status: timeline === undefined ? r : { ...r, timeline } };
      } catch (e) {
        // The file system's message goes as an argument, untranslated.
        return { ...base, error: readerError('exception', errorMessage(e)) };
      }
    }),
  );
}

/**
 * The archived plans of `root`: each folder's `SUMMARY.md`, read once for its data and its narrative, and nothing else of
 * the plan, so a long archive weighs little on the read. A summary that is missing or fails to read gives no data.
 */
async function loadHistory(files: Files, root: string): Promise<HistoryInput[]> {
  // `discover` never rejects on a missing or unreadable `_archive/`: it gives no plan.
  const archived = await discover(files, [root], { archive: true });
  return Promise.all(
    archived.map(async (p): Promise<HistoryInput> => {
      let text: string | undefined;
      try {
        text = await files.read(files.join(p.folder, SUMMARY_FILE));
      } catch {
        text = undefined;
      }
      return {
        folder: p.folder,
        name: p.name,
        summary: text === undefined ? null : parseSummary(text),
        narrative: text === undefined ? '' : summaryNarrative(text),
      };
    }),
  );
}

/** The plans and the ideas of `root`. Rejects only when `agent_plans/` itself cannot be read past. */
export async function readPlans(files: Files, root: string): Promise<Reading> {
  // `discoverIdeas` never rejects: an unreadable idea becomes `invalid`.
  const [plans, ideas, history] = await Promise.all([loadPlans(files, root), discoverIdeas(files, [root]), loadHistory(files, root)]);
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
  return { plans, ideas, inbox, runs, history };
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
    history: reading.history,
  };
}
