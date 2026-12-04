// `Files`, environment checks, and idea creation on top of Node, for hosts that run on it (the
// extension, the MCP server, the tests). Nothing here executes a file from the workspace or from the PATH.
import { accessSync, constants, statSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { stringsFor } from '@plan-relay/i18n';
import type { Failure, PlanStatus } from './contract';
import type { EnvironmentDeps } from './environment';
import type { Files } from './files';
import { formatIdeaMarkdown, isValidIdeaSlug, normalizeIdeaSlug, readIdea, type DiscoveredIdea } from './ideas';
import { readPlanInboxFromFiles, type OwnerInboxSnapshot } from './inbox';
import {
  readPlanJournalsFromFiles,
  readPlanTelemetryFromFiles,
  summarizeRunTelemetry,
  type ParsedRunJournal,
  type PlanTelemetrySnapshot,
  type ReadJournalsResult,
  type RunTelemetry,
} from './journal';
import { readStatus } from './status';
import { errorMessage } from './util';

function isExecutable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== 'win32') accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The PATH and PATHEXT of `env` (the process one by default; a test builds its own), the platform and the Node system. */
export function nodeEnvironment(env: NodeJS.ProcessEnv = process.env): EnvironmentDeps {
  return {
    path: env.PATH ?? env.Path,
    platform: process.platform,
    systemVersion: release(),
    pathext: env.PATHEXT,
    executable: isExecutable,
  };
}

function isMissing(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export const nodeFiles: Files = {
  async list(folder) {
    try {
      const entries = await readdir(folder, { withFileTypes: true });
      return entries.map((e) => ({ name: e.name, directory: e.isDirectory() }));
    } catch (e) {
      if (isMissing(e)) return undefined;
      throw e;
    }
  },
  async read(file) {
    try {
      return await readFile(file, 'utf8');
    } catch (e) {
      if (isMissing(e)) return undefined;
      throw e;
    }
  },
  join: (...parts) => join(...parts),
};

export interface CreateIdeaOptions {
  workspaceDir: string;
  title: string;
  slug?: string | undefined;
  summary?: string | undefined;
  questions?: string | readonly string[] | undefined;
  language?: string | undefined;
  now?: Date | undefined;
}

export type CreateIdeaErrorCode = 'invalid_title' | 'invalid_slug' | 'already_exists' | 'io_error';

export type CreateIdeaResult =
  { ok: true; idea: DiscoveredIdea; relativePath: string } | { ok: false; code: CreateIdeaErrorCode; error: string };

/**
 * Creates a new `open` idea file at `agent_plans/_ideas/<slug>.md`, normalizing/validating the slug
 * and refusing collisions without overwriting existing files.
 */
export async function createIdea(options: CreateIdeaOptions): Promise<CreateIdeaResult> {
  const strings = stringsFor(options.language);
  const cleanTitle = options.title.replace(/[\r\n]+/g, ' ').trim();
  if (cleanTitle.length === 0) {
    return { ok: false, code: 'invalid_title', error: strings.t('idea.emptyTitle') };
  }

  let slug: string;
  if (options.slug !== undefined) {
    const candidate = options.slug.trim();
    if (!isValidIdeaSlug(candidate)) {
      return {
        ok: false,
        code: 'invalid_slug',
        error: strings.t('idea.invalidSlug', options.slug),
      };
    }
    slug = candidate;
  } else {
    const derived = normalizeIdeaSlug(cleanTitle);
    if (!isValidIdeaSlug(derived)) {
      return {
        ok: false,
        code: 'invalid_slug',
        error: strings.t('idea.unslugifiableTitle'),
      };
    }
    slug = derived;
  }

  const workspace = resolve(options.workspaceDir);
  try {
    const st = await stat(workspace);
    if (!st.isDirectory()) {
      return { ok: false, code: 'io_error', error: strings.t('idea.workspaceNotDir', workspace) };
    }
  } catch (e) {
    return { ok: false, code: 'io_error', error: errorMessage(e) };
  }

  const ideasDir = join(workspace, 'agent_plans', '_ideas');
  const relativePath = `agent_plans/_ideas/${slug}.md`;
  const targetFile = join(ideasDir, `${slug}.md`);

  const markdown = formatIdeaMarkdown({
    title: cleanTitle,
    summary: options.summary,
    questions: options.questions,
    language: options.language,
    now: options.now,
  });

  try {
    await mkdir(ideasDir, { recursive: true });
    await writeFile(targetFile, markdown, { encoding: 'utf8', flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return { ok: false, code: 'already_exists', error: strings.t('idea.alreadyExists', relativePath) };
    }
    return { ok: false, code: 'io_error', error: errorMessage(e) };
  }

  return {
    ok: true,
    relativePath,
    idea: {
      folder: workspace,
      file: targetFile,
      ...readIdea(markdown, slug),
    },
  };
}

export interface PlanCommandSnapshot {
  status: PlanStatus;
  inbox: OwnerInboxSnapshot;
  journals: ParsedRunJournal[];
  latestJournal: ParsedRunJournal | null;
  telemetry: RunTelemetry;
}

/** Reads and parses all `notes/run-*.md` journals for a plan folder on disk. */
export async function readPlanJournals(planFolder: string): Promise<ReadJournalsResult> {
  return readPlanJournalsFromFiles(nodeFiles, planFolder);
}

/** Reads journals and computes local telemetry metrics for a plan folder on disk. */
export async function readPlanTelemetry(planFolder: string, status?: PlanStatus): Promise<PlanTelemetrySnapshot | Failure> {
  return readPlanTelemetryFromFiles(nodeFiles, planFolder, status);
}

/** Reads actionable `decision` and `human` inbox tasks for a plan folder on disk. */
export async function readPlanInbox(planFolder: string, status?: PlanStatus): Promise<OwnerInboxSnapshot | Failure> {
  return readPlanInboxFromFiles(nodeFiles, planFolder, status);
}

/** Reads status, owner inbox, run journals, and telemetry for a plan folder on disk in one pass. */
export async function readPlanCommandSnapshot(planFolder: string): Promise<PlanCommandSnapshot | Failure> {
  const status = await readStatus(nodeFiles, planFolder);
  if ('error' in status) return status;

  const [inbox, journalsRes] = await Promise.all([
    readPlanInboxFromFiles(nodeFiles, planFolder, status),
    readPlanJournalsFromFiles(nodeFiles, planFolder),
  ]);

  return {
    status,
    inbox,
    journals: journalsRes.journals,
    latestJournal: journalsRes.latest,
    telemetry: summarizeRunTelemetry(journalsRes.journals, status.tasks),
  };
}
