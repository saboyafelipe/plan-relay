// The preview's local server: the pane of a folder's plans, drawn as in Claude Code, at http://127.0.0.1:<port>/. It
// listens on the loopback only and answers only a request that comes from it, names it as the host (no other name can
// reach it through a DNS answer) and, for an event, comes from its own page. The files are read, never written, and
// only inside the folder; what the pane would send to the agent, a process or the clipboard is recorded on the page.
//
//   GET  /                      the page, for the view in the query (surface, columns, theme)
//   GET  /frame?<view>          the pane and the strip of calls as JSON
//   GET  /version               the number that moves each time the pane asks to be drawn again
//   POST /event?<view>          a gesture or an answer (JSON); replies with the frame drawn after it
import { randomBytes } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ModFs } from '../../../src/data/files';
import type { Dollar, FsEntry } from '../../../src/mod-api';
import { frame, parseView, previewPage } from '../page';
import { PreviewSession, type PageEvent } from '../session';

/** The loopback address the server listens on and accepts requests from. */
export const HOST = '127.0.0.1';

/** The largest event body read, in bytes. */
const MAX_BODY = 64 * 1024;

/** How long the server waits for the first read of the plans before it answers, and for the pane to settle after an event. */
const FIRST_READ_MS = 5_000;
const SETTLE_STEP_MS = 30;
const SETTLE_MAX_MS = 600;

function fsError(code: string, message: string): Error {
  return Object.assign(new Error(`${code}: ${message}`), { code });
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * `$.fs` over one folder of the disk, read-only: a relative path is taken from the folder, and a path that leaves it,
 * directly or through a link, is refused. `root` is the folder's real path.
 */
export function folderFs(root: string): ModFs {
  const inside = async (path: string): Promise<string> => {
    const absolute = resolve(root, path);
    if (!within(root, absolute)) throw fsError('EACCES', `outside the preview folder, '${path}'`);
    const real = await realpath(absolute);
    if (!within(root, real)) throw fsError('EACCES', `outside the preview folder, '${path}'`);
    return real;
  };
  return {
    exists: async (path) => {
      try {
        await stat(await inside(path));
        return true;
      } catch (error) {
        if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR' || codeOf(error) === 'EACCES') return false;
        throw error;
      }
    },
    read: async (path) => readFile(await inside(path), 'utf8'),
    list: async (path = '.') => {
      const folder = await inside(path);
      const names = await readdir(folder);
      return Promise.all(
        names.map(async (name): Promise<FsEntry> => {
          const info = await lstat(join(folder, name));
          const isLink = info.isSymbolicLink();
          const kind = isLink ? 'other' : info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other';
          return { name, kind, size: info.size, mtimeMs: kind === 'file' ? info.mtimeMs : 0, isLink };
        }),
      );
    },
  };
}

/** `$.clock` over the platform's timers; they never keep the process alive on their own. */
export function nodeClock(): Dollar['clock'] {
  return {
    now: () => Promise.resolve(Date.now()),
    after: (ms, fn) => {
      const t = setTimeout(fn, ms).unref();
      return { cancel: () => clearTimeout(t) };
    },
    every: (ms, fn) => {
      const t = setInterval(fn, ms).unref();
      return { cancel: () => clearInterval(t) };
    },
  };
}

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Waits until the pane stops asking to be drawn again, a little at a time and never for long. */
async function settled(session: PreviewSession, max = SETTLE_MAX_MS): Promise<void> {
  let seen = -1;
  for (let waited = 0; waited < max && seen !== session.version; waited += SETTLE_STEP_MS) {
    seen = session.version;
    await delay(SETTLE_STEP_MS);
  }
}

/** Whether a parsed body is an event the session takes. */
export function isEvent(body: unknown): body is PageEvent {
  if (typeof body !== 'object' || body === null) return false;
  const e = body as Record<string, unknown>;
  const str = (name: string) => typeof e[name] === 'string';
  switch (e.kind) {
    case 'press':
      return str('key');
    case 'input':
    case 'submit':
    case 'select':
      return str('key') && str('value');
    case 'link':
      return str('key') && str('href');
    case 'hotkey':
      return str('char');
    case 'answer':
      return Number.isInteger(e.call) && (e.outcome === 'ok' || e.outcome === 'fail');
    default:
      return false;
  }
}

function readBody(req: IncomingMessage): Promise<string | undefined> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => done(size <= MAX_BODY ? Buffer.concat(chunks).toString('utf8') : undefined));
    req.on('error', fail);
  });
}

export interface PreviewOptions {
  /** The folder whose `agent_plans/` the pane shows; the session's root. */
  folder: string;
  /** 0, or left out, takes a free port. */
  port?: number;
  language?: string | undefined;
}

export interface PreviewServer {
  readonly url: string;
  readonly port: number;
  readonly session: PreviewSession;
  close(): Promise<void>;
}

/** Starts the server, after the pane's first read of the plans, and says where it listens. */
export async function startPreview(options: PreviewOptions): Promise<PreviewServer> {
  const root = await realpath(resolve(options.folder));
  const session = new PreviewSession({ fs: folderFs(root), root, clock: nodeClock(), language: options.language });
  // The first draw starts the pane's reads; the page answers once the first one ended.
  session.tree(parseView(() => undefined));
  for (let waited = 0; session.version === 0 && waited < FIRST_READ_MS; waited += SETTLE_STEP_MS) await delay(SETTLE_STEP_MS);

  let port = 0;
  const origins = () => [`http://${HOST}:${port}`, `http://localhost:${port}`];

  const send = (res: ServerResponse, status: number, type: string, body: string, nonce?: string) => {
    const script = nonce === undefined ? "'none'" : `'nonce-${nonce}'`;
    res.writeHead(status, {
      'content-type': `${type}; charset=utf-8`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-src data:; script-src ${script}; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    });
    res.end(body);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // The socket listens on the IPv4 loopback, so a request from it carries that address.
    const host = req.headers.host;
    if (req.socket.remoteAddress !== HOST || host === undefined || !origins().includes(`http://${host}`)) {
      send(res, 403, 'text/plain', 'The preview answers only its own address.');
      return;
    }
    const url = new URL(String(req.url), `http://${host}`);
    const view = parseView((name) => url.searchParams.get(name));
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /') {
      const nonce = randomBytes(16).toString('base64');
      send(res, 200, 'text/html', previewPage(session, view, root, nonce), nonce);
    } else if (route === 'GET /frame') {
      send(res, 200, 'application/json', JSON.stringify(frame(session, view)));
    } else if (route === 'GET /version') {
      send(res, 200, 'text/plain', String(session.version));
    } else if (route === 'POST /event') {
      const origin = req.headers.origin;
      if ((origin !== undefined && !origins().includes(origin)) || !req.headers['content-type']?.startsWith('application/json')) {
        send(res, 403, 'text/plain', 'An event comes only from the preview page.');
        return;
      }
      const text = await readBody(req);
      let body: unknown;
      try {
        body = text === undefined ? undefined : JSON.parse(text);
      } catch {
        body = undefined;
      }
      if (!isEvent(body)) {
        send(res, 400, 'text/plain', 'Not an event of the preview.');
        return;
      }
      if (!session.dispatch(body)) {
        send(res, 404, 'text/plain', 'Nothing on the pane takes that event.');
        return;
      }
      await settled(session);
      send(res, 200, 'application/json', JSON.stringify(frame(session, view)));
    } else {
      send(res, 404, 'text/plain', 'Not found.');
    }
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => send(res, 500, 'text/plain', String(error)));
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port ?? 0, HOST, done);
  });
  port = (server.address() as AddressInfo).port;
  return {
    url: `http://${HOST}:${port}/`,
    port,
    session,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
