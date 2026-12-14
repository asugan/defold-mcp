import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';
import { createServer } from '../../src/server.js';
import type { GameOutput, McpResult } from '../../src/types/index.js';

// Compare actual rendered locations, not whole-frame hashes or just the Lua logs.
function checkScene(png: Buffer, moved: boolean) {
  const rgb = execFileSync('convert', ['png:-', '-resize', '800x600!', '-depth', '8', 'rgb:-'], {
    input: png, maxBuffer: 800 * 600 * 3,
  });
  const channel = (x: number, y: number, c: number) => rgb[(y * 800 + x) * 3 + c];
  expect(channel(moved ? 240 : 200, 120, 2)).toBeGreaterThan(220);
  expect(channel(moved ? 320 : 120, 400, 0)).toBeGreaterThan(220);
  expect(channel(moved ? 200 : 240, 120, 2)).toBeLessThan(50);
  expect(channel(moved ? 120 : 320, 400, 0)).toBeLessThan(50);
}

// Use a separate opt-in: the real game must keep focus and the pointer will move.
it.runIf(process.env.DEFOLD_PLAY_TEST === '1')('replays a scene twice and aborts on focus loss', async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), 'defold-play-'));
  const server = createServer({ projectRoot, logLevel: 'error' });
  const client = new Client({ name: 'play-test', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const call = async <T = unknown>(name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const [{ text }] = result.content as { text: string }[];
    return JSON.parse(text) as McpResult<T>;
  };
  const shot = async (processId: number) => {
    const result = await client.callTool({ name: 'defold_screenshot', arguments: { processId } });
    expect(result.isError).not.toBe(true);
    const [{ data }] = result.content as { data: string }[];
    return Buffer.from(data, 'base64');
  };
  try {
    await cp(resolve('tests/fixtures/play-project'), projectRoot, { recursive: true });
    await server.connect(local);
    await client.connect(remote);
    for (let run = 0; run < 2; run++) {
      const launch = await call<GameOutput>('defold_run', { build: run === 0 });
      expect(launch.success, launch.error?.message).toBe(true);
      if (!launch.data) throw new Error('No game returned');
      const { processId } = launch.data;
      const output = async () => {
        const { data } = await call<GameOutput>('defold_get_process_output', { processId });
        if (!data) throw new Error('Missing game output');
        return data;
      };
      await vi.waitFor(async () => expect((await output()).output).toContain('play ready'), { timeout: 5000 });
      const before = await vi.waitFor(async () => {
        const png = await shot(processId);
        checkScene(png, false);
        return png;
      }, { timeout: 4000, interval: 150 });
      const width = before.readUInt32BE(16);
      const height = before.readUInt32BE(20);
      const at = (x: number, y: number) => ({ x: Math.floor(width * x / 800), y: Math.floor(height * y / 600) });
      const click = { type: 'click', ...at(400, 300) };
      const drag = { type: 'drag', from: at(120, 400), to: at(320, 400), durationMs: 350 };
      const bad = await call('defold_play_sequence', { processId, steps: [click, { ...drag, to: { x: width, y: 0 } }] });
      expect(bad.data, bad.error?.message).toMatchObject({ completedSteps: 0, failedStepIndex: 1 });
      expect((await output()).output).not.toContain('SCRIPT: started');
      const result = await call('defold_play_sequence', { processId, steps: [
        click, { type: 'wait', durationMs: 250 }, { type: 'key', key: 'RIGHT', durationMs: 500 }, drag,
      ] });
      expect(result.success, result.error?.message).toBe(true);
      expect(result.data).toMatchObject({ completedSteps: 4 });
      await vi.waitFor(async () => {
        expect((await output()).output).toMatch(/started.*right down.*right up.*drag begin.*player=240 block=320,200/s);
      }, { timeout: 2000 });
      await vi.waitFor(async () => checkScene(await shot(processId), true), { timeout: 2000 });

      if (run === 0) {
        const abort = new AbortController();
        const hold = client.callTool({ name: 'defold_key', arguments: { processId, key: 'RIGHT', durationMs: 5000 } },
          undefined, { signal: abort.signal });
        await vi.waitFor(async () => expect((await output()).output.match(/right down/g)).toHaveLength(2));
        abort.abort();
        await expect(hold).rejects.toThrow();
        await vi.waitFor(async () => expect((await output()).output.match(/right up/g)).toHaveLength(2));
        const [move, tap] = await Promise.all([
          call('defold_drag', { processId, from: drag.to, to: drag.from, durationMs: 500 }),
          call('defold_key', { processId, key: 'RIGHT' }),
        ]);
        expect([move.success, tap.success]).toEqual([true, true]);
        expect((await output()).output).toMatch(/player=280 block=120,200.*right down.*right up/s);
        expect((await call('defold_click', { processId, ...at(400, 300) })).success).toBe(true);
      } else {
        const pending = call('defold_play_sequence', { processId, steps: [
          { type: 'wait', durationMs: 50 }, { ...drag, from: drag.to, to: drag.from, durationMs: 5000 },
          { type: 'key', key: 'RIGHT' },
        ] });
        await vi.waitFor(async () => expect((await output()).output.match(/drag begin/g)).toHaveLength(2), { timeout: 2000 });
        // An independent client takes focus mid-drag. Watch for misdirected input
        // and verify that no physical mouse button is held on the X server.
        const observer = promisify(execFile)('python3', ['-c', `
from Xlib import X, display
import time
d = display.Display()
r = d.screen().root
w = r.create_window(0, 0, 8, 8, 0, X.CopyFromParent, override_redirect=True,
                    event_mask=X.ButtonPressMask|X.ButtonReleaseMask|X.KeyPressMask|X.KeyReleaseMask)
previous = d.get_input_focus().focus
w.map()
w.set_input_focus(X.RevertToParent, X.CurrentTime)
d.sync()
time.sleep(0.4)
assert not (r.query_pointer().mask & X.Button1Mask)
assert not d.pending_events()
if d.get_input_focus().focus == w:
    previous.set_input_focus(X.RevertToParent, X.CurrentTime)
d.close()
`]);
        const [interrupted] = await Promise.all([pending, observer]);
        expect(interrupted.error?.message).toMatch(/focus/);
        expect(interrupted.data).toMatchObject({ completedSteps: 1, failedStepIndex: 1 });
        expect((await output()).output.match(/right down/g)).toHaveLength(1);
        await vi.waitFor(async () => expect((await output()).output.match(/player=240 block=/g)).toHaveLength(2));
      }
      expect((await call('defold_stop', { processId })).success).toBe(true);
      await vi.waitFor(async () => expect((await output()).status).toBe('exited'), { timeout: 4000 });
      expect((await call('defold_key', { processId, key: 'RIGHT' })).error?.code).toBe('PROCESS_NOT_FOUND');
    }
  } finally {
    await client.close();
    await server.close();
    await rm(projectRoot, { recursive: true, force: true });
  }
}, 60000);
