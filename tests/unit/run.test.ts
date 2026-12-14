import { describe, it, expect } from 'vitest';
import { defoldStop, defoldListProcesses, defoldGetProcessOutput } from '../../src/tools/run.js';

import { GameProcesses, parseRuntimeOutput } from '../../src/defold/process.js';

const games = new GameProcesses();

describe('process tools', () => {
  it('rejects screenshot requests for arbitrary PIDs', async () => {
    await expect(games.screenshot(process.pid)).rejects.toThrow('defold_run');
  });

  it('extracts Lua locations and engine errors without counting stack frames twice', () => {
    const logs = [
      'DEBUG:SCRIPT: ready',
      'ERROR:SCRIPT: player/player.script:29: attempt to index a nil value',
      'stack traceback:',
      '  player/player.script:29: in function init',
      'WARNING:DLIB: Unable to convert value',
      'ERROR:ENGINE: Unable to load bootstrap data.',
    ].join('\n');
    expect(parseRuntimeOutput(logs)).toEqual([
      { severity: 'error', file: 'player/player.script', line: 29, message: 'SCRIPT: attempt to index a nil value' },
      { severity: 'warning', message: 'DLIB: Unable to convert value' },
      { severity: 'error', message: 'ENGINE: Unable to load bootstrap data.' },
    ]);
  });

  it('refuses to stop a process not started by this MCP', () => {
    const result = defoldStop(games, { processId: 99999 });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe('PROCESS_NOT_FOUND');
  });

  it('lists running processes', () => {
    const result = defoldListProcesses(games);
    expect(result.success).toBe(true);
    expect(Array.isArray(result.data?.processes)).toBe(true);
  });

  it('refuses output for a process not started by this MCP', () => {
    const result = defoldGetProcessOutput(games, { processId: 99999 });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe('PROCESS_NOT_FOUND');
  });
});
