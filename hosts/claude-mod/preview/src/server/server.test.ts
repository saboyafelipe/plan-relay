import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect, createServer as socketServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { folderFs, HOST, isEvent, nodeClock, startPreview, type PreviewServer } from './server';

const FIXTURE = 'fixtures/demo-project';

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A request with the headers as given, Host included, which fetch would not let a test set. */
function call(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = request(
      { host: HOST, port, path, method: options.method ?? 'GET', headers: { host: `${HOST}:${port}`, ...options.headers } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', fail);
    req.end(options.body);
  });
}

const event = (port: number, body: unknown, headers: Record<string, string> = {}) =>
  call(port, '/event?surface=desktop', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://${HOST}:${port}`, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('folderFs', () => {
  let root: string;
  let outside: string;
  let socket: Server;

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'preview-root-')));
    outside = realpathSync(mkdtempSync(join(tmpdir(), 'preview-outside-')));
    mkdirSync(join(root, 'agent_plans'));
    writeFileSync(join(root, 'agent_plans', 'note.md'), 'inside');
    writeFileSync(join(outside, 'secret.md'), 'outside');
    symlinkSync(outside, join(root, 'away'));
    symlinkSync(join(root, 'agent_plans'), join(root, 'link-in'));
    socket = socketServer();
    await new Promise<void>((done) => socket.listen(join(root, 'agent_plans', 'live.sock'), done));
  });

  afterAll(() => {
    socket.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('reads and lists inside the folder, from a relative or an absolute path', async () => {
    const fs = folderFs(root);
    expect(await fs.read('agent_plans/note.md')).toBe('inside');
    expect(await fs.read(join(root, 'agent_plans', 'note.md'))).toBe('inside');
    expect(await fs.read('link-in/note.md')).toBe('inside');
    expect(await fs.exists('agent_plans')).toBe(true);
    expect(await fs.exists('agent_plans/none.md')).toBe(false);
    expect(await fs.exists('agent_plans/note.md/below')).toBe(false);
    const entries = await fs.list();
    expect(entries.map((e) => [e.name, e.kind, e.isLink]).sort()).toEqual([
      ['agent_plans', 'dir', false],
      ['away', 'other', true],
      ['link-in', 'other', true],
    ]);
    expect(entries.find((e) => e.name === 'agent_plans')?.mtimeMs).toBe(0);
    const inner = await fs.list('agent_plans');
    expect(inner.find((e) => e.name === 'live.sock')).toMatchObject({ kind: 'other', mtimeMs: 0, isLink: false });
    const note = inner.find((e) => e.name === 'note.md');
    expect(note).toMatchObject({ kind: 'file', size: 6, isLink: false });
    expect(note?.mtimeMs).toBeGreaterThan(0);
  });

  it('refuses a path that leaves the folder, directly or through a link, and says a missing one is missing', async () => {
    const fs = folderFs(root);
    await expect(fs.read('../secret.md')).rejects.toMatchObject({ code: 'EACCES' });
    await expect(fs.read(join(outside, 'secret.md'))).rejects.toMatchObject({ code: 'EACCES' });
    await expect(fs.read('away/secret.md')).rejects.toMatchObject({ code: 'EACCES' });
    await expect(fs.list('away')).rejects.toMatchObject({ code: 'EACCES' });
    expect(await fs.exists('away/secret.md')).toBe(false);
    await expect(fs.read('agent_plans/none.md')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.exists(`${'x'.repeat(300)}/y`)).rejects.toMatchObject({ code: 'ENAMETOOLONG' });
  });
});

describe('nodeClock', () => {
  it('tells the time and runs and cancels timers', async () => {
    const clock = nodeClock();
    expect(Math.abs((await clock.now()) - Date.now())).toBeLessThan(1000);
    const fired: string[] = [];
    clock.after(1, () => fired.push('after'));
    clock.after(1, () => fired.push('cancelled')).cancel();
    const every = clock.every(1, () => fired.push('every'));
    await new Promise((done) => setTimeout(done, 20));
    every.cancel();
    expect(fired).toContain('after');
    expect(fired).toContain('every');
    expect(fired).not.toContain('cancelled');
  });
});

describe('isEvent', () => {
  it('takes only the events of the page, with their fields', () => {
    const good = [
      { kind: 'press', key: 'k' },
      { kind: 'input', key: 'k', value: '' },
      { kind: 'submit', key: 'k', value: 'v' },
      { kind: 'select', key: 'k', value: 'v' },
      { kind: 'link', key: 'k', href: 'https://a.example' },
      { kind: 'hotkey', char: '1' },
      { kind: 'answer', call: 1, outcome: 'fail' },
    ];
    const bad = [
      null,
      'press',
      { kind: 'press' },
      { kind: 'input', key: 'k' },
      { kind: 'link', key: 'k' },
      { kind: 'hotkey' },
      { kind: 'answer', call: 1.5, outcome: 'ok' },
      { kind: 'answer', call: 1, outcome: 'maybe' },
      { kind: 'write', key: 'k' },
    ];
    expect(good.every(isEvent)).toBe(true);
    expect(bad.filter(isEvent)).toEqual([]);
  });
});

describe('the preview server', () => {
  let server: PreviewServer;

  beforeAll(async () => {
    server = await startPreview({ folder: FIXTURE });
  });

  afterAll(() => server.close());

  it('listens on the loopback and serves the page of the fixture with the pane’s tabs, under a strict policy', async () => {
    expect(server.url).toBe(`http://${HOST}:${server.port}/`);
    const page = await call(server.port, '/?surface=vscode&columns=100&theme=light');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    for (const tab of ['inbox', 'now', 'plans', 'ideas']) expect(page.body).toContain(`data-key="tab-${tab}"`);
    expect(page.body).toContain('site-de-receitas');
    const nonce = /<script nonce="([^"]+)">/.exec(page.body)?.[1];
    expect(page.headers['content-security-policy']).toContain(`script-src 'nonce-${nonce}'`);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    // The name localhost reaches it too.
    expect((await call(server.port, '/', { headers: { host: `localhost:${server.port}` } })).status).toBe(200);
  });

  it('answers the version, the frame and an event that changes the pane', async () => {
    const version = Number((await call(server.port, '/version')).body);
    expect(Number.isInteger(version)).toBe(true);
    const now = await event(server.port, { kind: 'press', key: 'tab-now' });
    expect(now.status).toBe(200);
    expect((JSON.parse(now.body) as { pane: string }).pane).not.toContain('data-key="plan:');
    const plans = await event(server.port, { kind: 'press', key: 'tab-plans' });
    const drawn = JSON.parse(plans.body) as { pane: string; calls: string; version: number };
    expect(drawn.pane).toMatch(/data-key="plan:[^"]*site-de-receitas"/);
    expect(drawn.version).toBeGreaterThan(version);
    const frame = JSON.parse((await call(server.port, '/frame?surface=terminal')).body) as { pane: string };
    expect(frame.pane).toContain('pr-terminal');
    expect((await event(server.port, { kind: 'press', key: 'tab-plans' }, { origin: '' })).status).toBe(403);
    expect(
      (
        await call(server.port, '/event', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"kind":"hotkey","char":"z"}',
        })
      ).status,
    ).toBe(404);
  });

  it('refuses another host name, another origin, another body type, a bad body and an unknown route', async () => {
    expect((await call(server.port, '/', { headers: { host: `evil.example:${server.port}` } })).status).toBe(403);
    expect((await event(server.port, { kind: 'press', key: 'tab-now' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await event(server.port, { kind: 'press', key: 'tab-now' }, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await event(server.port, '{not json')).status).toBe(400);
    expect((await event(server.port, { kind: 'write', path: '/etc/hosts' })).status).toBe(400);
    expect((await event(server.port, 'x'.repeat(70 * 1024))).status).toBe(400);
    expect((await event(server.port, { kind: 'press', key: 'nowhere' })).status).toBe(404);
    expect((await call(server.port, '/agent_plans/site-de-receitas/plan.json')).status).toBe(404);
    expect((await call(server.port, '/', { method: 'POST' })).status).toBe(404);
  });

  it('refuses a request with no host, and says what a handler that throws threw', async () => {
    const raw = await new Promise<string>((done) => {
      const s = connect(server.port, HOST, () => s.end('GET / HTTP/1.0\r\n\r\n'));
      let text = '';
      s.on('data', (chunk) => (text += chunk.toString()));
      s.on('end', () => done(text));
    });
    expect(raw).toMatch(/^HTTP\/1\.1 403/);

    const tree = server.session.tree({ surface: 'desktop', columns: 73, theme: 'dark' });
    const throwing = {
      type: 'Button',
      props: {
        key: 'throws',
        onPress: () => {
          throw new Error('bad press');
        },
      },
      children: [],
    };
    (tree.children as unknown[]).push(throwing);
    const reply = await event(server.port, { kind: 'press', key: 'throws' });
    expect(reply.status).toBe(500);
    expect(reply.body).toBe('Error: bad press');
  });

  it('fails to start on a port already taken', async () => {
    await expect(startPreview({ folder: FIXTURE, port: server.port })).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});
