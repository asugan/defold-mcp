import { z } from 'zod';
import { buildProject, parseBuildOutput } from '../defold/build.js';
import { getProjectInfo } from '../utils/project.js';
import type { ProjectConfig, McpResult, BuildResult, Diagnostic } from '../types/index.js';

export const BuildSchema = z.object({
  platform: z.string().trim().min(1).optional().describe('Bob target (default: host platform).'),
  configuration: z.enum(['debug', 'release', 'headless']).default('debug'),
});

export const GetBuildErrorsSchema = z.object({
  output: z.string().optional(),
});

export async function defoldBuild(
  config: ProjectConfig,
  args: z.infer<typeof BuildSchema>,
): Promise<McpResult<BuildResult>> {
  const info = await getProjectInfo(config.projectRoot, config.defoldPath);
  const result = await buildProject(config.projectRoot, info.defold, {
    platform: args.platform,
    configuration: args.configuration,
  });
  return {
    success: result.exitCode === 0,
    data: result,
    summary:
      result.exitCode === 0
        ? `Build completed in ${result.durationMs}ms.`
        : `Build failed with exit code ${result.exitCode}.`,
    diagnostics: result.diagnostics,
  };
}

export function defoldGetBuildErrors(
  _config: ProjectConfig,
  args: z.infer<typeof GetBuildErrorsSchema>,
): McpResult<{ diagnostics: Diagnostic[] }> {
  const output = args.output ?? '';
  const diagnostics = parseBuildOutput(output);
  return { success: true, data: { diagnostics } };
}
