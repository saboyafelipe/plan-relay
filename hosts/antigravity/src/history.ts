// The archived plans for the History tab: `agent_plans/_archive/*`, each with the data and the narrative of its
// `SUMMARY.md`. A summary that is missing or cannot be read leaves a card with the name only; one plan never takes
// down the others.
import { discover, readPlanSummaryFromFiles, summaryNarrative, SUMMARY_FILE } from '../../../core/reader/src/index.ts';
import { nodeFiles } from '../../../core/reader/src/node.ts';
import type { HistoryInput } from '../../../core/panel/src/index.ts';

export async function loadHistory(folders: string[]): Promise<HistoryInput[]> {
  const archived = await discover(nodeFiles, folders, { archive: true });
  return Promise.all(
    archived.map(async (p): Promise<HistoryInput> => {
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
