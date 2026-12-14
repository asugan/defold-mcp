import { expect, it, vi } from 'vitest';
import { appendFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../../src/server.js';
import type { GameOutput, McpResult } from '../../src/types/index.js';

// Opt in because this launches real windows on the developer's display.
it.runIf(process.env.DEFOLD_RUNTIME_TEST === '1')('starts, inspects, captures and stops a real game', async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), 'defold game '));
  const server = createServer({ projectRoot, logLevel: 'error' });
  const client = new Client({ name: 'runtime-test', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [{ text }] = result.content as { text: string }[];
    return JSON.parse(text) as McpResult<GameOutput>;
  };
  try {
    await cp(resolve('tests/fixtures/sample-project'), projectRoot, { recursive: true });
    await appendFile(join(projectRoot, 'game.project'), '\n[render]\nclear_color_blue = 0.5\n');
    await writeFile(join(projectRoot, 'player/player.script'), [
      'function init(self)',
      '  print("runtime ready")',
      '  timer.delay(0.8, false, function()',
      '    error("intentional runtime error")',
      '  end)',
      'end',
    ].join('\n'));
    await server.connect(local);
    await client.connect(remote);
    const missing = await call('defold_run', { build: false });
    expect(missing.success).toBe(false);
    const launch = await call('defold_run');
    expect(launch.success, launch.error?.message ?? launch.data?.output).toBe(true);
    const args = { processId: launch.data?.processId };
    await vi.waitFor(async () => {
      const live = await call('defold_get_process_output', args);
      expect(live.data?.status).toBe('running');
      expect(live.data?.output).toContain('runtime ready');
      expect(live.diagnostics).toContainEqual({
        severity: 'error', file: 'player/player.script', line: 4, message: 'SCRIPT: intentional runtime error',
      });
    }, { timeout: 8000, interval: 200 });
    const shot = await client.callTool({ name: 'defold_screenshot', arguments: args });
    expect(shot.content).toMatchObject([{ type: 'image', mimeType: 'image/png' }]);
    const [{ data }] = shot.content as { data: string }[];
    expect(Buffer.from(data, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect((await call('defold_stop', args)).success).toBe(true);
    await vi.waitFor(async () => {
      const last = await call('defold_get_process_output', args);
      expect(last.data?.status).toBe('exited');
      expect(last.data?.output).toContain('stack traceback');
    }, { timeout: 4000 });
    expect((await call('defold_stop', args)).success).toBe(false);
    expect((await call('defold_list_processes')).data).toMatchObject({ processes: [] });
    // A broken edit must not silently relaunch the previous compiled game.
    await writeFile(join(projectRoot, 'player/player.script'), 'function init( invalid syntax');
    expect((await call('defold_run')).error?.code).toBe('BUILD_FAILED');
    expect((await call('defold_list_processes')).data).toMatchObject({ processes: [] });
  } finally {
    await client.close();
    await server.close();
    await rm(projectRoot, { recursive: true, force: true });
  }
}, 60000);
