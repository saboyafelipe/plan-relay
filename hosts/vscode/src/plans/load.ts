// Joins discovery and state reading: one result per plan, with state or error.
// The states are read in parallel and one plan's failure does not affect the others.
import { nodeFiles } from '@plan-relay/reader/node';
import type { HistoryInput } from '@plan-relay/panel';
import {
  readerError,
  readPlanSummaryFromFiles,
  readPlanTimelineFromFiles,
  summaryNarrative,
  SUMMARY_FILE,
  type ReaderError,
  type PlanStatus,
  type TimelineEvent,
} from './contract';
import { discoverArchivedPlans, discoverPlans, readPlanStatus } from './status';
import { errorMessage } from '../util';

interface Base {
  workspaceFolder: string;
  name: string;
  folder: string;
}

/** The status of a plan with the events of its `notes/timeline.tsv` (empty when the file is missing or unreadable). */
export type LoadedStatus = PlanStatus & { timeline?: TimelineEvent[] };

export type LoadedPlan = (Base & { status: LoadedStatus }) | (Base & { error: ReaderError });

export async function load(folders: string[]): Promise<LoadedPlan[]> {
  const discovered = await discoverPlans(folders);
  return Promise.all(
    discovered.map(async (p): Promise<LoadedPlan> => {
      const base = { workspaceFolder: p.workspaceFolder, name: p.name, folder: p.folder };
      try {
        const r = 'error' in p ? p : await readPlanStatus(p.folder);
        if ('error' in r) return { ...base, error: r.error };
        return { ...base, status: { ...r, timeline: await readTimeline(p.folder) } };
      } catch (e) {
        // The third-party (fs) message goes as an argument, untranslated.
        return { ...base, error: readerError('exception', errorMessage(e)) };
      }
    }),
  );
}

/** The timeline of a plan; a file that cannot be read counts as no events, so it never hides the plan. */
async function readTimeline(folder: string): Promise<TimelineEvent[]> {
  try {
    return await readPlanTimelineFromFiles(nodeFiles, folder);
  } catch {
    return [];
  }
}

/**
 * The archived plans (`agent_plans/_archive/*`) for the History tab, each with the data and the narrative of its
 * `SUMMARY.md`. A summary that is missing or cannot be read leaves a card with the name only; one plan never
 * takes down the others.
 */
export async function loadHistory(folders: string[]): Promise<HistoryInput[]> {
  const discovered = await discoverArchivedPlans(folders);
  return Promise.all(
    discovered.map(async (p): Promise<HistoryInput> => {
      const card = { folder: p.folder, name: p.name };
      try {
        const data = await readPlanSummaryFromFiles(nodeFiles, p.folder);
        if (data === null || 'error' in data) return { ...card, summary: null, narrative: '' };
        const text = await nodeFiles.read(nodeFiles.join(p.folder, SUMMARY_FILE));
        return { ...card, summary: data, narrative: text === undefined ? '' : summaryNarrative(text) };
      } catch {
        return { ...card, summary: null, narrative: '' };
      }
    }),
  );
}
