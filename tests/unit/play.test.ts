import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameInput } from '../../src/defold/play.js';
import { GameProcesses } from '../../src/defold/process.js';
import * as screenshot from '../../src/defold/screenshot.js';
import { defoldPlay, playTools } from '../../src/tools/play.js';

const games = new GameProcesses();
const processId = process.pid;
const at = { x: 12, y: 34 };
const click = { type: 'click', ...at };
const wait = { type: 'wait', durationMs: 10000 };
const call = (name: Parameters<typeof defoldPlay>[1], args: object) =>
  defoldPlay(games, name, { processId, ...args }, new AbortController().signal);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('play tools', () => {
  it('publishes the nested point and step schemas, not just an opaque array', () => {
    const schema = playTools.find((tool) => tool.name === 'defold_play_sequence')?.inputSchema;
    expect(schema).toMatchObject({
      required: ['processId', 'steps'], additionalProperties: false,
      properties: { steps: { minItems: 1, maxItems: 64, items: { anyOf: [
        { required: ['x', 'y', 'type'] }, { required: ['key', 'type'] },
        { properties: { from: { required: ['x', 'y'] }, to: { required: ['x', 'y'] } } },
        { required: ['type', 'durationMs'] },
      ] } } },
    });
  });

  it.each([
    ['defold_click', at], ['defold_key', { key: 'SPACE' }],
    ['defold_drag', { from: at, to: at, durationMs: 200 }], ['defold_play_sequence', { steps: [wait] }],
  ] as const)('rejects an unowned PID for %s before looking up a window', async (name, args) => {
    const lookup = vi.spyOn(screenshot, 'findWindow');
    expect((await call(name, args)).error?.code).toBe('PROCESS_NOT_FOUND');
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    { ...click, x: -1 }, { ...click, y: 0.5 }, { ...click, windowId: '0x42' },
    { type: 'key', key: 'CTRL+Q' }, { type: 'key', key: 'RIGHT', durationMs: 0 },
    { type: 'drag', from: at, to: { x: 4 }, durationMs: 20 },
    { type: 'wait', durationMs: 10001 }, { type: 'shell' },
  ])('preflights every step before sending any input: %j', async (bad) => {
    const input = vi.spyOn(games, 'input');
    const result = await call('defold_play_sequence', { steps: [click, bad] });
    expect(result.data).toMatchObject({ completedSteps: 0, failedStepIndex: 1 });
    expect(input).not.toHaveBeenCalled();
  });

  it('limits the step count and total requested duration including taps', async () => {
    for (const steps of [[], Array(65).fill(click), [wait, wait, wait, click]]) {
      expect((await call('defold_play_sequence', { steps })).error?.code).toBe('PLAY_FAILED');
    }
    expect((await call('defold_click', { ...at, windowId: 123 })).error?.code).toBe('PLAY_FAILED');
  });

  it('normalizes a tap and reports partial progress for an interrupted replay', async () => {
    const input = new GameInput(processId);
    vi.spyOn(games, 'input').mockReturnValue(input);
    const play = vi.spyOn(input, 'play').mockResolvedValueOnce({ completedSteps: 1 });
    expect((await call('defold_key', { key: 'RIGHT' })).success).toBe(true);
    expect(play.mock.calls[0][0]).toEqual([{ type: 'key', key: 'RIGHT', durationMs: 60 }]);
    play.mockResolvedValueOnce({ completedSteps: 1, failedStepIndex: 1, reason: 'focus lost' });
    const result = await call('defold_play_sequence', { steps: [click, wait] });
    expect(result.success).toBe(false);
    expect(result.data).toMatchObject({ completedSteps: 1, failedStepIndex: 1, reason: 'focus lost' });
  });

  it.runIf(process.platform === 'linux')('serializes lookups and drops queued input on shutdown', async () => {
    vi.stubEnv('DISPLAY', ':test');
    const input = new GameInput(processId);
    const lookup = vi.spyOn(screenshot, 'findWindow').mockImplementation((_pid, signal) => new Promise((resolve) => {
      signal?.addEventListener('abort', () => resolve(undefined), { once: true });
    }));
    const request = new AbortController();
    const first = input.play([{ type: 'click', ...at }], request.signal);
    const second = input.play([{ type: 'click', ...at }], request.signal);
    await Promise.resolve();
    expect(lookup).toHaveBeenCalledTimes(1);
    input.close();
    await expect(first).rejects.toThrow('Game stopped');
    await expect(second).rejects.toThrow('Game stopped');
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
