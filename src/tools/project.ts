import { z } from 'zod';
import { getProjectInfo } from '../utils/project.js';
import type { ProjectConfig, McpResult, DefoldProjectInfo } from '../types/index.js';

export const GetProjectSchema = z.object({});
export const SetProjectSchema = z.object({
  path: z.string().min(1).describe('Project directory or game.project file; use "auto" to rediscover.'),
});

export async function defoldGetProject(config: ProjectConfig): Promise<McpResult<DefoldProjectInfo>> {
  const info = await getProjectInfo(config.projectRoot, config.defoldPath);
  return { success: true, data: info };
}
