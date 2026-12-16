// Native MCP Resources (plan-relay://) for plans, tasks, ideas, and autopilot run logs,
// with strict path-containment and symlink checks inside active workspace agent_plans/ roots.
import type { Stats } from 'node:fs';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { ResourceTemplate, type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError, type Resource } from '@modelcontextprotocol/sdk/types.js';
import {
  discover,
  discoverIdeas,
  readStatus,
  type DiscoveredIdea,
  type DiscoveredPlan,
  type PlanStatus,
  type ReaderError,
} from '../../../../core/reader/src/index.ts';
import { nodeFiles } from '../../../../core/reader/src/node.ts';

export const RESOURCE_NOT_FOUND_CODE = -32002;
const MARKDOWN_MIME = 'text/markdown';

export interface PreloadedPlan {
  workspaceFolder: string;
  name: string;
  folder: string;
  status?: PlanStatus;
  error?: ReaderError;
}

export interface PlanRelayResourceRegistry {
  syncResourceList(
    folders: readonly string[],
    preloaded?: { plans: readonly PreloadedPlan[]; ideas: readonly DiscoveredIdea[] },
  ): Promise<boolean>;
}

interface LocatedPlanDir {
  workspaceFolder: string;
  name: string;
  folder: string;
  realFolder: string;
}

interface ResourceSlices {
  planOverview?: string;
  planMap?: string;
  planTask?: string;
  planRun?: string;
  idea?: string;
}

/** Returns true when `target` is strictly contained inside `parent` without escaping segments. */
export function isInside(parent: string, target: string): boolean {
  const rel = relative(resolve(parent), resolve(target));
  return rel !== '' && !rel.startsWith('..') && !rel.includes('..\\');
}

export function planOverviewUri(planName: string): string {
  return `plan-relay://plan/${encodeURIComponent(planName)}/plan.md`;
}

export function planMapUri(planName: string): string {
  return `plan-relay://plan/${encodeURIComponent(planName)}/MAP.md`;
}

export function planTaskUri(planName: string, taskId: string): string {
  return `plan-relay://plan/${encodeURIComponent(planName)}/task/${encodeURIComponent(taskId)}`;
}

export function planLatestRunUri(planName: string): string {
  return `plan-relay://plan/${encodeURIComponent(planName)}/run/latest`;
}

export function ideaResourceUri(slug: string): string {
  return `plan-relay://idea/${encodeURIComponent(slug)}`;
}

function decodeSegment(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new McpError(ErrorCode.InvalidParams, `Invalid ${label}: empty resource segment.`);
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new McpError(ErrorCode.InvalidParams, `Invalid ${label}: malformed URI encoding.`);
  }
  if (
    decoded.length === 0 ||
    decoded === '.' ||
    decoded === '..' ||
    decoded.includes('/') ||
    decoded.includes('\\') ||
    decoded.includes('\0') ||
    decoded.includes('..') ||
    decoded.startsWith('.') ||
    decoded.startsWith('_')
  ) {
    throw new McpError(ErrorCode.InvalidParams, `Refused: ${label} is outside agent_plans/.`);
  }
  return decoded;
}

async function safeLstat(target: string): Promise<Stats | undefined> {
  try {
    return await lstat(target);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw err;
  }
}

async function safeStat(target: string): Promise<Stats | undefined> {
  try {
    return await stat(target);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw err;
  }
}

async function resolveRealpathOrRefuse(target: string, message: string): Promise<string> {
  try {
    return await realpath(target);
  } catch {
    throw new McpError(ErrorCode.InvalidParams, message);
  }
}

async function resolveSafeSubdir(
  parentLogical: string,
  parentReal: string,
  childName: string,
  refusalMessage: string,
): Promise<{ logicalDir: string; realDir: string } | undefined> {
  const logicalDir = resolve(parentLogical, childName);
  if (!isInside(parentLogical, logicalDir)) {
    throw new McpError(ErrorCode.InvalidParams, refusalMessage);
  }
  const lst = await safeLstat(logicalDir);
  if (!lst) return undefined;
  const realDir = await resolveRealpathOrRefuse(logicalDir, refusalMessage);
  if (!isInside(parentReal, realDir)) {
    throw new McpError(ErrorCode.InvalidParams, refusalMessage);
  }
  const st = await safeStat(realDir);
  if (!st?.isDirectory()) return undefined;
  return { logicalDir, realDir };
}

async function resolveAgentPlansRoot(workspaceFolder: string): Promise<{ logicalDir: string; realDir: string } | undefined> {
  const logicalWorkspace = resolve(workspaceFolder);
  const wsStat = await safeStat(logicalWorkspace);
  if (!wsStat?.isDirectory()) return undefined;
  const realWorkspace = await resolveRealpathOrRefuse(logicalWorkspace, 'Refused: workspace path is invalid.');
  return resolveSafeSubdir(logicalWorkspace, realWorkspace, 'agent_plans', 'Refused: agent_plans/ escapes workspace.');
}

async function resolveSafeFile(baseDir: string, realBaseDir: string, relPath: string): Promise<string | undefined> {
  const candidate = resolve(baseDir, relPath);
  if (!isInside(baseDir, candidate)) {
    throw new McpError(ErrorCode.InvalidParams, 'Refused: resource path is outside agent_plans/.');
  }
  const lst = await safeLstat(candidate);
  if (!lst) return undefined;
  const realTarget = await resolveRealpathOrRefuse(candidate, 'Refused: resource path is outside agent_plans/.');
  if (!isInside(realBaseDir, realTarget)) {
    throw new McpError(ErrorCode.InvalidParams, 'Refused: resource path is outside agent_plans/.');
  }
  const st = await safeStat(realTarget);
  if (!st?.isFile()) return undefined;
  return realTarget;
}

async function resolveSafeCandidateFile(baseDir: string, realBaseDir: string, candidates: readonly string[]): Promise<string | undefined> {
  for (const relPath of candidates) {
    const found = await resolveSafeFile(baseDir, realBaseDir, relPath);
    if (found) return found;
  }
  return undefined;
}

async function resolveSafeCandidateQuiet(baseDir: string, realBaseDir: string, candidates: readonly string[]): Promise<string | undefined> {
  try {
    return await resolveSafeCandidateFile(baseDir, realBaseDir, candidates);
  } catch {
    return undefined;
  }
}

async function locatePlanDir(folders: readonly string[], planName: string): Promise<LocatedPlanDir | undefined> {
  for (const workspaceFolder of folders) {
    const root = await resolveAgentPlansRoot(workspaceFolder);
    if (!root) continue;

    const planDir = await resolveSafeSubdir(root.logicalDir, root.realDir, planName, 'Refused: plan path is outside agent_plans/.');
    if (!planDir) continue;

    const planJson = await resolveSafeFile(planDir.logicalDir, planDir.realDir, 'plan.json');
    if (!planJson) continue;

    return {
      workspaceFolder,
      name: planName,
      folder: planDir.logicalDir,
      realFolder: planDir.realDir,
    };
  }
  return undefined;
}

async function locateIdeaFile(folders: readonly string[], slug: string): Promise<string | undefined> {
  for (const workspaceFolder of folders) {
    const root = await resolveAgentPlansRoot(workspaceFolder);
    if (!root) continue;

    const ideasDir = await resolveSafeSubdir(root.logicalDir, root.realDir, '_ideas', 'Refused: ideas path is outside agent_plans/.');
    if (!ideasDir) continue;

    const file = await resolveSafeFile(ideasDir.logicalDir, ideasDir.realDir, `${slug}.md`);
    if (file) return file;
  }
  return undefined;
}

function isSafePlanFolder(plan: { workspaceFolder: string; name: string; folder: string }): Promise<string | undefined> {
  return (async () => {
    try {
      const root = await resolveAgentPlansRoot(plan.workspaceFolder);
      if (!root) return undefined;
      if (!isInside(root.logicalDir, plan.folder)) return undefined;
      const realPlan = await resolveRealpathOrRefuse(plan.folder, 'Refused');
      if (!isInside(root.realDir, realPlan)) return undefined;
      return realPlan;
    } catch {
      return undefined;
    }
  })();
}

function isValidListedIdea(idea: DiscoveredIdea): boolean {
  if (!idea.file.endsWith('.md')) return false;
  if (!idea.slug || idea.slug.startsWith('.') || idea.slug.startsWith('_')) return false;
  return !idea.slug.includes('/') && !idea.slug.includes('\\') && !idea.slug.includes('..');
}

async function loadSafeStatuses(
  folders: readonly string[],
  preloadedPlans?: readonly PreloadedPlan[],
): Promise<Array<{ name: string; folder: string; realFolder: string; status?: PlanStatus }>> {
  const discovered: Array<{ workspaceFolder: string; name: string; folder: string; status?: PlanStatus; error?: ReaderError }> =
    preloadedPlans
      ? preloadedPlans.map((p) => ({
          workspaceFolder: p.workspaceFolder,
          name: p.name,
          folder: p.folder,
          ...(p.status ? { status: p.status } : {}),
          ...(p.error ? { error: p.error } : {}),
        }))
      : (await discover(nodeFiles, [...folders])).map((p: DiscoveredPlan) => ({
          workspaceFolder: p.workspaceFolder,
          name: p.name,
          folder: p.folder,
        }));

  const entries: Array<{ name: string; folder: string; realFolder: string; status?: PlanStatus }> = [];
  for (const plan of discovered) {
    const realFolder = await isSafePlanFolder(plan);
    if (!realPlanSafe(plan.name, realFolder)) continue;
    let status = plan.status;
    if (!status && !plan.error) {
      const loaded = await readStatus(nodeFiles, realFolder);
      if (!('error' in loaded)) status = loaded;
    }
    entries.push({
      name: plan.name,
      folder: plan.folder,
      realFolder,
      ...(status ? { status } : {}),
    });
  }
  return entries;
}

function realPlanSafe(name: string, realFolder: string | undefined): realFolder is string {
  return Boolean(realFolder && name && !name.startsWith('.') && !name.startsWith('_'));
}

function assembleSignature(slices: ResourceSlices): string {
  return [
    `planOverview:${slices.planOverview ?? ''}`,
    `planMap:${slices.planMap ?? ''}`,
    `planTask:${slices.planTask ?? ''}`,
    `planRun:${slices.planRun ?? ''}`,
    `idea:${slices.idea ?? ''}`,
  ].join('\n');
}

function areAllSlicesReady(slices: ResourceSlices): boolean {
  return (
    slices.planOverview !== undefined &&
    slices.planMap !== undefined &&
    slices.planTask !== undefined &&
    slices.planRun !== undefined &&
    slices.idea !== undefined
  );
}

/**
 * Registers `plan-relay://` resource templates for plans (`plan.md`, `MAP.md`), tasks (`task/<id>`),
 * latest autopilot run logs (`run/latest`), and ideas (`idea/<slug>`), plus list-changed tracking.
 */
export function registerPlanRelayResources(server: McpServer, resolveWorkspaceFolders: () => Promise<string[]>): PlanRelayResourceRegistry {
  const listedSlices: ResourceSlices = {};
  let lastSignature: string | undefined;

  const updateSlice = (key: keyof ResourceSlices, sig: string) => {
    listedSlices[key] = sig;
    if (areAllSlicesReady(listedSlices)) {
      lastSignature = assembleSignature(listedSlices);
    }
  };

  const listPlanDocResources = async (
    folders: readonly string[],
    candidates: readonly string[],
    buildResource: (planName: string) => Resource,
    preloadedPlans?: readonly PreloadedPlan[],
  ): Promise<{ resources: Resource[]; signature: string }> => {
    const discovered = preloadedPlans ? preloadedPlans : await discover(nodeFiles, [...folders]);
    const resources: Resource[] = [];
    const keys: string[] = [];
    for (const plan of discovered) {
      const realFolder = await isSafePlanFolder(plan);
      if (!realPlanSafe(plan.name, realFolder)) continue;
      const found = await resolveSafeCandidateQuiet(plan.folder, realFolder, candidates);
      if (!found) continue;
      resources.push(buildResource(plan.name));
      keys.push(plan.name);
    }
    return { resources, signature: keys.join('|') };
  };

  const listTaskResources = (
    plans: ReadonlyArray<{ name: string; folder: string; realFolder: string; status?: PlanStatus }>,
  ): Promise<{ resources: Resource[]; signature: string }> =>
    (async () => {
      const resources: Resource[] = [];
      const keys: string[] = [];
      for (const plan of plans) {
        if (!plan.status) continue;
        for (const task of plan.status.tasks) {
          const safeTaskFile = await resolveSafeCandidateQuiet(plan.folder, plan.realFolder, [task.file]);
          if (!safeTaskFile) continue;
          resources.push({
            uri: planTaskUri(plan.name, task.id),
            name: `${plan.name}/${task.id}`,
            title: `${task.id} — ${task.title} (${plan.name})`,
            description: `[${task.group}] ${task.title} (${plan.name}: ${task.file})`,
            mimeType: MARKDOWN_MIME,
          });
          keys.push(`${plan.name}:${task.id}:${task.file}`);
        }
      }
      return { resources, signature: keys.join('|') };
    })();

  const listRunResources = (
    plans: ReadonlyArray<{ name: string; folder: string; realFolder: string; status?: PlanStatus }>,
  ): Promise<{ resources: Resource[]; signature: string }> =>
    (async () => {
      const resources: Resource[] = [];
      const keys: string[] = [];
      for (const plan of plans) {
        const runLog = plan.status?.run?.log;
        if (!runLog) continue;
        const safeRunFile = await resolveSafeCandidateQuiet(plan.folder, plan.realFolder, [runLog]);
        if (!safeRunFile) continue;
        resources.push({
          uri: planLatestRunUri(plan.name),
          name: `${plan.name}/${runLog}`,
          title: `${plan.name} — ${runLog}`,
          description: `Latest autopilot log (${runLog}) for plan ${plan.name}`,
          mimeType: MARKDOWN_MIME,
        });
        keys.push(`${plan.name}:${runLog}`);
      }
      return { resources, signature: keys.join('|') };
    })();

  const listIdeaResources = async (
    folders: readonly string[],
    preloadedIdeas?: readonly DiscoveredIdea[],
  ): Promise<{ resources: Resource[]; signature: string }> => {
    const discovered = preloadedIdeas ? preloadedIdeas : await discoverIdeas(nodeFiles, [...folders]);
    const resources: Resource[] = [];
    const keys: string[] = [];
    for (const idea of discovered) {
      if (!isValidListedIdea(idea)) continue;
      const safeIdea = await locateIdeaFile([idea.folder], idea.slug).catch(() => undefined);
      if (!safeIdea) continue;
      resources.push({
        uri: ideaResourceUri(idea.slug),
        name: `idea/${idea.slug}`,
        title: `${idea.slug} — ${idea.title}`,
        description: `[${idea.status}] ${idea.title}`,
        mimeType: MARKDOWN_MIME,
      });
      keys.push(`${idea.slug}:${idea.file}`);
    }
    return { resources, signature: keys.join('|') };
  };

  const completePlanNames = async (value: string): Promise<string[]> => {
    const folders = await resolveWorkspaceFolders();
    const discovered = await discover(nodeFiles, folders);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const plan of discovered) {
      const realFolder = await isSafePlanFolder(plan);
      if (!realPlanSafe(plan.name, realFolder)) continue;
      if (!seen.has(plan.name) && plan.name.startsWith(value)) {
        seen.add(plan.name);
        out.push(plan.name);
      }
    }
    return out;
  };

  const completeTaskIds = async (value: string, context?: { arguments?: Record<string, string> }): Promise<string[]> => {
    const folders = await resolveWorkspaceFolders();
    const rawPlanName = context?.arguments?.name;
    if (rawPlanName) {
      let planName: string;
      try {
        planName = decodeSegment(rawPlanName, 'plan name');
      } catch {
        return [];
      }
      const planDir = await locatePlanDir(folders, planName).catch(() => undefined);
      if (!planDir) return [];
      const status = await readStatus(nodeFiles, planDir.realFolder);
      if ('error' in status) return [];
      return status.tasks.map((t) => t.id).filter((id) => id.startsWith(value));
    }
    const plans = await loadSafeStatuses(folders);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const plan of plans) {
      if (!plan.status) continue;
      for (const task of plan.status.tasks) {
        if (!seen.has(task.id) && task.id.startsWith(value)) {
          seen.add(task.id);
          out.push(task.id);
        }
      }
    }
    return out;
  };

  const completeIdeaSlugs = async (value: string): Promise<string[]> => {
    const folders = await resolveWorkspaceFolders();
    const { resources } = await listIdeaResources(folders);
    return resources.map((r) => r.name.replace(/^idea\//, '')).filter((slug) => slug.startsWith(value));
  };

  const readPlanDoc = async (uri: URL, rawPlanName: unknown, candidates: readonly string[], docLabel: string) => {
    const planName = decodeSegment(rawPlanName, 'plan name');
    const folders = await resolveWorkspaceFolders();
    const planDir = await locatePlanDir(folders, planName);
    if (!planDir) {
      throw new McpError(RESOURCE_NOT_FOUND_CODE, `Plan not found: ${planName}`);
    }
    const target = await resolveSafeCandidateFile(planDir.folder, planDir.realFolder, candidates);
    if (!target) {
      throw new McpError(RESOURCE_NOT_FOUND_CODE, `${docLabel} not found: ${planName}`);
    }
    const text = await readFile(target, 'utf8');
    return { contents: [{ uri: uri.toString(), mimeType: MARKDOWN_MIME, text }] };
  };

  server.registerResource(
    'plan-overview',
    new ResourceTemplate('plan-relay://plan/{name}/plan.md', {
      list: async () => {
        const folders = await resolveWorkspaceFolders();
        const result = await listPlanDocResources(folders, ['PLAN.md', 'plan.md'], (name) => ({
          uri: planOverviewUri(name),
          name: `${name}/plan.md`,
          title: `${name} — PLAN.md`,
          description: `Overview for plan ${name}`,
          mimeType: MARKDOWN_MIME,
        }));
        updateSlice('planOverview', result.signature);
        return { resources: result.resources };
      },
      complete: { name: completePlanNames },
    }),
    {
      title: 'Plan Overview',
      description: 'Plan overview document (PLAN.md) inside agent_plans/<name>/',
      mimeType: MARKDOWN_MIME,
    },
    (uri, variables) => readPlanDoc(uri, variables.name, ['PLAN.md', 'plan.md'], 'Plan overview'),
  );

  server.registerResource(
    'plan-map',
    new ResourceTemplate('plan-relay://plan/{name}/MAP.md', {
      list: async () => {
        const folders = await resolveWorkspaceFolders();
        const result = await listPlanDocResources(folders, ['MAP.md', 'map.md'], (name) => ({
          uri: planMapUri(name),
          name: `${name}/MAP.md`,
          title: `${name} — MAP.md`,
          description: `Task map for plan ${name}`,
          mimeType: MARKDOWN_MIME,
        }));
        updateSlice('planMap', result.signature);
        return { resources: result.resources };
      },
      complete: { name: completePlanNames },
    }),
    {
      title: 'Plan Task Map',
      description: 'Generated task map (MAP.md) inside agent_plans/<name>/',
      mimeType: MARKDOWN_MIME,
    },
    (uri, variables) => readPlanDoc(uri, variables.name, ['MAP.md', 'map.md'], 'Plan map'),
  );

  server.registerResource(
    'plan-task',
    new ResourceTemplate('plan-relay://plan/{name}/task/{id}', {
      list: async () => {
        const folders = await resolveWorkspaceFolders();
        const plans = await loadSafeStatuses(folders);
        const result = await listTaskResources(plans);
        updateSlice('planTask', result.signature);
        return { resources: result.resources };
      },
      complete: {
        name: completePlanNames,
        id: completeTaskIds,
      },
    }),
    {
      title: 'Plan Task',
      description: 'Task specification and log inside agent_plans/<name>/phase-*/',
      mimeType: MARKDOWN_MIME,
    },
    async (uri, variables) => {
      const planName = decodeSegment(variables.name, 'plan name');
      const taskId = decodeSegment(variables.id, 'task id');
      const folders = await resolveWorkspaceFolders();
      const planDir = await locatePlanDir(folders, planName);
      if (!planDir) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Plan not found: ${planName}`);
      }
      const status = await readStatus(nodeFiles, planDir.realFolder);
      if ('error' in status) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Plan status not found: ${planName}`);
      }
      const task = status.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Task ${taskId} not found in plan ${planName}`);
      }
      const target = await resolveSafeFile(planDir.folder, planDir.realFolder, task.file);
      if (!target) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Task file not found: ${task.file}`);
      }
      const text = await readFile(target, 'utf8');
      return { contents: [{ uri: uri.toString(), mimeType: MARKDOWN_MIME, text }] };
    },
  );

  server.registerResource(
    'plan-latest-run',
    new ResourceTemplate('plan-relay://plan/{name}/run/latest', {
      list: async () => {
        const folders = await resolveWorkspaceFolders();
        const plans = await loadSafeStatuses(folders);
        const result = await listRunResources(plans);
        updateSlice('planRun', result.signature);
        return { resources: result.resources };
      },
      complete: { name: completePlanNames },
    }),
    {
      title: 'Plan Latest Autopilot Log',
      description: 'Latest autopilot journal (notes/run-*.md) inside agent_plans/<name>/',
      mimeType: MARKDOWN_MIME,
    },
    async (uri, variables) => {
      const planName = decodeSegment(variables.name, 'plan name');
      const folders = await resolveWorkspaceFolders();
      const planDir = await locatePlanDir(folders, planName);
      if (!planDir) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Plan not found: ${planName}`);
      }
      const status = await readStatus(nodeFiles, planDir.realFolder);
      if ('error' in status || !status.run) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Autopilot run log not found for plan ${planName}`);
      }
      const target = await resolveSafeFile(planDir.folder, planDir.realFolder, status.run.log);
      if (!target) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Autopilot run log not found: ${status.run.log}`);
      }
      const text = await readFile(target, 'utf8');
      return { contents: [{ uri: uri.toString(), mimeType: MARKDOWN_MIME, text }] };
    },
  );

  server.registerResource(
    'idea',
    new ResourceTemplate('plan-relay://idea/{slug}', {
      list: async () => {
        const folders = await resolveWorkspaceFolders();
        const result = await listIdeaResources(folders);
        updateSlice('idea', result.signature);
        return { resources: result.resources };
      },
      complete: { slug: completeIdeaSlugs },
    }),
    {
      title: 'Plan Relay Idea',
      description: 'Idea document inside agent_plans/_ideas/',
      mimeType: MARKDOWN_MIME,
    },
    async (uri, variables) => {
      const slug = decodeSegment(variables.slug, 'idea slug');
      const folders = await resolveWorkspaceFolders();
      const target = await locateIdeaFile(folders, slug);
      if (!target) {
        throw new McpError(RESOURCE_NOT_FOUND_CODE, `Idea not found: ${slug}`);
      }
      const text = await readFile(target, 'utf8');
      return { contents: [{ uri: uri.toString(), mimeType: MARKDOWN_MIME, text }] };
    },
  );

  return {
    async syncResourceList(
      folders: readonly string[],
      preloaded?: { plans: readonly PreloadedPlan[]; ideas: readonly DiscoveredIdea[] },
    ): Promise<boolean> {
      const [plans, overview, map, idea] = await Promise.all([
        loadSafeStatuses(folders, preloaded?.plans),
        listPlanDocResources(folders, ['PLAN.md', 'plan.md'], (name) => ({ uri: planOverviewUri(name), name }), preloaded?.plans),
        listPlanDocResources(folders, ['MAP.md', 'map.md'], (name) => ({ uri: planMapUri(name), name }), preloaded?.plans),
        listIdeaResources(folders, preloaded?.ideas),
      ]);
      const [task, run] = await Promise.all([listTaskResources(plans), listRunResources(plans)]);
      const nextSignature = assembleSignature({
        planOverview: overview.signature,
        planMap: map.signature,
        planTask: task.signature,
        planRun: run.signature,
        idea: idea.signature,
      });
      if (lastSignature === undefined) {
        lastSignature = nextSignature;
        return false;
      }
      if (nextSignature === lastSignature) {
        return false;
      }
      lastSignature = nextSignature;
      if (server.isConnected()) {
        await server.server.sendResourceListChanged();
      }
      return true;
    },
  };
}
