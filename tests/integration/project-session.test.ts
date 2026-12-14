import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../../src/server.js';
import { loadConfig } from '../../src/config.js';
import type { McpResult } from '../../src/types/index.js';

let workspace: string;
let first: string;
let second: string;
let client: Client;

beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'defold-session-')));
  first = join(workspace, 'game one');
  second = join(workspace, 'game two');
  for (const root of [first, second]) {
    await mkdir(join(root, 'main', 'scripts'), { recursive: true });
    await writeFile(join(root, 'game.project'), '[project]\ntitle = Example\n');
  }
  vi.spyOn(process, 'cwd').mockReturnValue(workspace);
  vi.stubEnv('DEFOLD_PROJECT_ROOT', undefined);
});

afterEach(async () => {
  await client?.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(workspace, { recursive: true, force: true });
});

async function connect(roots?: string[], argv: string[] = []) {
  const server = createServer({ ...(await loadConfig(argv)), logLevel: 'error' });
  client = new Client({ name: 'test', version: '1' }, { capabilities: roots ? { roots: {} } : {} });
  if (roots) {
    client.setRequestHandler(ListRootsRequestSchema, () => ({
      roots: roots.map((path) => ({ uri: pathToFileURL(path).href })),
    }));
  }
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await server.connect(local);
  await client.connect(remote);
}

async function call(name: string, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [{ text }] = result.content as { text: string }[];
  return JSON.parse(text) as McpResult<{ path: string }>;
}

describe('Defold project selection over MCP', () => {
  it('starts unbound, blocks writes and discovers a project created later', async () => {
    await connect();
    expect((await client.listTools()).tools.some((tool) => tool.name === 'defold_set_project')).toBe(true);
    const failed = await call('defold_write_file', { path: 'stray.txt', content: 'test' });
    expect(failed.error?.message).toContain('defold_set_project');
    await expect(readFile(join(workspace, 'stray.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(join(workspace, 'game.project'), '[project]\n');
    expect((await call('defold_get_project')).data?.path).toBe(workspace);
  });

  it('uses the nearest cwd ancestor when the client has no roots', async () => {
    await writeFile(join(workspace, 'game.project'), '[project]\n');
    vi.spyOn(process, 'cwd').mockReturnValue(join(first, 'main', 'scripts'));
    await connect();
    expect((await call('defold_get_project')).data?.path).toBe(first);
  });

  it('prefers roots to cwd, deduplicates ancestors and follows workspace changes', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(second);
    const roots = [first, join(first, 'main'), join(workspace, 'deleted')];
    await connect(roots);
    expect((await call('defold_get_project')).data?.path).toBe(first);
    roots.push(second);
    expect((await call('defold_get_project')).error?.message).toContain('Multiple Defold projects');
    roots.splice(0, 3);
    expect((await call('defold_get_project')).data?.path).toBe(second);
  });

  it('switches tools and resources together; invalid switches preserve the last selection', async () => {
    await connect([first]);
    const selected = await call('defold_set_project', { path: join(second, 'game.project') });
    expect(selected.data?.path).toBe(second);
    expect((await call('defold_set_project', { path: workspace })).success).toBe(false);
    const resource = await client.readResource({ uri: 'defold://project' });
    const [content] = resource.contents;
    if (!('text' in content)) throw new Error('Expected JSON resource');
    expect(JSON.parse(content.text)).toMatchObject({ data: { path: second } });
    expect((await call('defold_create_file', { path: 'check.txt', content: 'ok' })).success).toBe(true);
    expect(await readFile(join(second, 'check.txt'), 'utf8')).toBe('ok');
    await expect(readFile(join(first, 'check.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    await rm(join(second, 'game.project'));
    expect((await call('defold_get_project')).success).toBe(false);
    expect((await call('defold_set_project', { path: 'auto' })).data?.path).toBe(first);
  });

  it('keeps explicitly configured roots pinned and gives CLI precedence', async () => {
    vi.stubEnv('DEFOLD_PROJECT_ROOT', first);
    expect((await loadConfig([])).projectRoot).toBe(first);
    await connect([first], ['--project', second]);
    expect((await client.listTools()).tools.some((t) => t.name === 'defold_set_project')).toBe(false);
    expect((await call('defold_set_project', { path: first })).success).toBe(false);
    expect((await call('defold_get_project')).data?.path).toBe(second);
  });
});
