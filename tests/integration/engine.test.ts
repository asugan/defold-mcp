import { describe, it, expect } from 'vitest';
import { cp, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { detectDefoldEngine } from '../../src/utils/project.js';
import { buildProject } from '../../src/defold/build.js';
import { BuildSchema, defoldBuild } from '../../src/tools/build.js';

const FIXTURES = resolve(process.cwd(), 'tests', 'fixtures', 'sample-project');

describe('Defold engine integration', () => {
  it('detects whether Defold is available', async () => {
    const engine = await detectDefoldEngine();
    // This test is informational; it should not fail if Defold is absent.
    expect(typeof engine.available).toBe('boolean');
  });

  it('reports an unavailable engine', async () => {
    const result = await buildProject(FIXTURES, undefined);
    expect(result.exitCode).not.toBe(0);
    expect(result.diagnostics.some((d) => d.message.includes('Defold was not detected'))).toBe(true);
  });

  it('builds the sample on the host platform with Bob', async (ctx) => {
    const engine = await detectDefoldEngine();
    if (!engine.path || !(await stat(join(engine.path, '..', 'packages', 'bob.jar')).catch(() => null))) {
      return ctx.skip();
    }
    const projectRoot = await mkdtemp(join(tmpdir(), 'defold-build-'));
    try {
      await cp(FIXTURES, projectRoot, { recursive: true });
      const result = await defoldBuild({ projectRoot, logLevel: 'error' }, BuildSchema.parse({}));
      expect(result.success, result.data?.stderr || result.data?.stdout).toBe(true);
      const output = join(projectRoot, 'build', 'default');
      expect(result.data?.outputLocation).toBe(output);
      expect((await stat(join(output, 'game.projectc'))).isFile()).toBe(true);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  }, 60000);
});
