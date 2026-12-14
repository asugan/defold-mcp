import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { GameProcesses } from '../defold/process.js';
import type { McpResult } from '../types/index.js';
import { createError, ErrorCodes } from '../utils/errors.js';
import { ProcessSchema } from './run.js';

const pixel = z.number().int().min(0).max(32767);
const point = z.object({ x: pixel, y: pixel }).strict();
const durationMs = z.number().int().min(1).max(10000);
const key = z.string().regex(/^(?:[A-Z0-9]|LEFT|RIGHT|UP|DOWN|SPACE|ENTER|ESCAPE|TAB|BACKSPACE|DELETE|HOME|END|PAGE_UP|PAGE_DOWN|F(?:[1-9]|1[0-2]))$/)
  .describe('Uppercase key name, e.g. RIGHT, SPACE, ENTER, ESCAPE, A, 0, F1. One key, no chords.');
const press = z.object({ key, durationMs: durationMs.default(60) }).strict();
const drag = z.object({ from: point, to: point, durationMs }).strict();
const step = z.discriminatedUnion('type', [
  point.extend({ type: z.literal('click') }),
  press.extend({ type: z.literal('key') }),
  drag.extend({ type: z.literal('drag') }),
  z.object({ type: z.literal('wait'), durationMs }).strict(),
]);
export type PlayStep = z.infer<typeof step>;

const commands = {
  defold_click: {
    description: 'Left-click a point. Moves the pointer.',
    schema: ProcessSchema.merge(point).transform(({ processId, ...p }) => ({
      processId, steps: [{ type: 'click' as const, ...p }],
    })),
  },
  defold_key: {
    description: 'Hold a named key for durationMs (default 60 ms), then release.',
    schema: ProcessSchema.merge(press).transform(({ processId, ...p }) => ({
      processId, steps: [{ type: 'key' as const, ...p }],
    })),
  },
  defold_drag: {
    description: 'Drag with the left button from one point to another. Moves the pointer.',
    schema: ProcessSchema.merge(drag).transform(({ processId, ...p }) => ({
      processId, steps: [{ type: 'drag' as const, ...p }],
    })),
  },
  defold_play_sequence: {
    description: 'Replay up to 64 click/key/drag/wait steps (30 s total). Mouse steps move the pointer.',
    schema: ProcessSchema.extend({ steps: z.array(step).min(1).max(64) }).strict(),
  },
};

export const playTools = Object.entries(commands).map(([name, { description, schema }]) => ({
  name,
  description: `${description} Requires the focused X11 game from defold_run. Use screenshot pixels from top left.`,
  inputSchema: zodToJsonSchema(schema, { $refStrategy: 'none' }),
}));

export async function defoldPlay(
  games: GameProcesses, name: keyof typeof commands, args: unknown, signal: AbortSignal,
): Promise<McpResult> {
  const start = performance.now();
  const elapsedMs = () => Math.round(performance.now() - start);
  let completedSteps = 0;
  let failedStepIndex = 0;
  try {
    const { processId, steps } = commands[name].schema.parse(args);
    let total = 0;
    for (const [i, action] of steps.entries()) {
      total += action.type === 'click' ? 60 : action.durationMs;
      if (total > 30000) {
        failedStepIndex = i;
        throw new Error('Sequence exceeds 30000 ms.');
      }
    }
    const input = games.input(processId);
    if (!input) {
      return { success: false, error: createError(ErrorCodes.PROCESS_NOT_FOUND, 'Expected a running game started by defold_run.') };
    }
    const result = await input.play(steps, signal);
    completedSteps = result.completedSteps;
    if (result.reason) {
      failedStepIndex = result.failedStepIndex ?? completedSteps;
      throw new Error(result.reason);
    }
    return { success: true, data: { processId, completedSteps, elapsedMs: elapsedMs() } };
  } catch (err) {
    const issue = err instanceof z.ZodError ? err.issues[0] : undefined;
    if (typeof issue?.path[1] === 'number') failedStepIndex = issue.path[1];
    const reason = issue ? `${issue.path.join('.')}: ${issue.message}` : err instanceof Error ? err.message : String(err);
    return {
      success: false, error: createError('PLAY_FAILED', reason),
      data: { completedSteps, elapsedMs: elapsedMs(), failedStepIndex, reason },
    };
  }
}
