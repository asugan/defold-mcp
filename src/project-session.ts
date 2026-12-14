import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectConfig, ServerConfig } from './types/index.js';
import { isDefoldProject } from './utils/project.js';

// Explicit selections must match exactly. Never silently fall back to a parent.
export async function requireProject(path: string): Promise<string> {
  const absolute = resolve(path);
  const root = await realpath(basename(absolute) === 'game.project' ? dirname(absolute) : absolute);
  if (!(await isDefoldProject(root))) {
    throw new Error(`Expected a regular game.project file in ${root}.`);
  }
  return root;
}

async function findProject(start: string): Promise<string | undefined> {
  let dir = await realpath(start);
  if (!(await stat(dir)).isDirectory()) dir = dirname(dir);
  for (;;) {
    if (await isDefoldProject(dir)) return dir;
    const parent = dirname(dir);
    if (dir === parent) return undefined;
    dir = parent;
  }
}

export class ProjectSession {
  private selected?: string;

  constructor(
    private readonly settings: ServerConfig,
    private readonly listRoots: () => Promise<{ uri: string }[]>,
  ) {}

  private async discover(): Promise<string> {
    const matches = new Set<string>();
    for (const { uri } of await this.listRoots()) {
      if (!uri.startsWith('file:')) continue;
      try {
        const root = await findProject(fileURLToPath(uri));
        if (root) matches.add(root);
      } catch (err) {
        // Clients may still list workspace folders that have been removed.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    }
    if (matches.size > 1) {
      throw new Error(`Multiple Defold projects. Choose one with defold_set_project: ${[...matches].join(', ')}`);
    }
    const root = [...matches][0] ?? (await findProject(process.cwd()));
    if (!root) {
      throw new Error(
        'No game.project found in MCP roots, cwd or their parents. Use defold_set_project with a project path.',
      );
    }
    return root;
  }

  async select(path: string): Promise<string> {
    if (this.settings.projectRoot) {
      throw new Error('Project pinned by --project or DEFOLD_PROJECT_ROOT. Restart without it to switch projects.');
    }
    const root = path === 'auto' ? await this.discover() : await requireProject(path);
    this.selected = path === 'auto' ? undefined : root;
    return root;
  }

  // Snapshot the project for a whole request, even if another request switches it.
  async current(): Promise<ProjectConfig> {
    const fixed = this.settings.projectRoot ?? this.selected;
    const projectRoot = fixed ?? (await this.discover());
    if (fixed && ((await realpath(fixed)) !== fixed || !(await isDefoldProject(fixed)))) {
      throw new Error(`Selected project is no longer valid: ${fixed}`);
    }
    return { ...this.settings, projectRoot };
  }
}
