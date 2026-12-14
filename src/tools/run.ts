import { z } from 'zod';
import { bobJarPath, buildProject } from '../defold/build.js';
import { GameProcesses, parseRuntimeOutput } from '../defold/process.js';
import { detectDefoldEngine } from '../utils/project.js';
import type { GameOutput, ProjectConfig, McpResult, RunningProcess } from '../types/index.js';
import { createError, ErrorCodes, defoldNotFoundError } from '../utils/errors.js';

export const RunSchema = z.object({
  configuration: z.enum(['debug', 'release']).default('debug'),
  build: z.boolean().default(true).describe('Build for this host first. Set false to reuse build/default.'),
});

export const ProcessSchema = z.object({ processId: z.number().int().positive() });
export const ListProcessesSchema = z.object({});

export async function defoldRun(
  games: GameProcesses,
  config: ProjectConfig,
  args: z.infer<typeof RunSchema>,
): Promise<McpResult<GameOutput>> {
  const engine = await detectDefoldEngine(config.defoldPath);
  if (!engine.path) return { success: false, error: defoldNotFoundError() };
  if (args.build) {
    const build = await buildProject(config.projectRoot, engine, { configuration: args.configuration });
    if (build.exitCode !== 0) {
      return {
        success: false,
        error: createError(ErrorCodes.BUILD_FAILED, (build.stdout + '\n' + build.stderr).trim() || 'Bob build failed.'),
        diagnostics: build.diagnostics,
      };
    }
  }
  const game = await games.start(config.projectRoot, bobJarPath(engine.path), args.configuration);
  const failed = game.status === 'exited' && game.exitCode !== 0;
  return {
    success: !failed,
    data: game,
    diagnostics: parseRuntimeOutput(game.output),
    summary: `dmengine ${game.status} (PID ${game.processId}).`,
    error: failed ? createError('RUNTIME_FAILED', 'dmengine exited during startup. See data.output.') : undefined,
  };
}

function notFound(processId: number): McpResult<never> {
  return {
    success: false,
    error: createError(ErrorCodes.PROCESS_NOT_FOUND, `No matching game for PID ${processId} in this session.`),
  };
}

export function defoldStop(games: GameProcesses, { processId }: z.infer<typeof ProcessSchema>): McpResult {
  if (!games.stop(processId)) return notFound(processId);
  return { success: true, data: { processId, stopped: true }, summary: `Stopping game ${processId}.` };
}

export function defoldGetProcessOutput(
  games: GameProcesses,
  { processId }: z.infer<typeof ProcessSchema>,
): McpResult<GameOutput> {
  const game = games.get(processId);
  if (!game) return notFound(processId);
  return { success: true, data: game, diagnostics: parseRuntimeOutput(game.output) };
}

export function defoldListProcesses(games: GameProcesses): McpResult<{ processes: RunningProcess[] }> {
  return { success: true, data: { processes: games.list() } };
}
