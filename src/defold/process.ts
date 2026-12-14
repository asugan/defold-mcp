import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Diagnostic, GameOutput, RunningProcess } from '../types/index.js';
import { createPathResolver } from '../security/paths.js';
import { logger } from '../utils/logger.js';
import { captureWindow } from './screenshot.js';
import { GameInput } from './play.js';

const exec = promisify(execFile);
const MAX_OUTPUT = 256 * 1024;
const MAX_FINISHED = 10;

export function parseRuntimeOutput(output: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const line of output.split(/\r?\n/)) {
    const entry = /^(ERROR|WARNING|FATAL):([^:]+):\s*(.*)$/.exec(line);
    if (!entry) continue;
    const [, level, subsystem, text] = entry;
    const location = /^(.+?\.(?:lua|script|gui_script|render_script)):(\d+):\s*(.*)$/.exec(text);
    diagnostics.push({
      severity: level === 'WARNING' ? 'warning' : 'error',
      file: location?.[1],
      line: location ? Number(location[2]) : undefined,
      message: `${subsystem}: ${location?.[3] ?? text}`,
    });
  }
  return diagnostics;
}

function engineEntry(configuration: 'debug' | 'release'): string {
  const platforms: Partial<Record<NodeJS.Platform, string>> = { linux: 'linux', darwin: 'macos', win32: 'win32' };
  const os = platforms[process.platform];
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
  if (!os || (arch !== 'x86_64' && !(arch === 'arm64' && os === 'macos'))) {
    throw new Error(`No bundled desktop engine for ${process.platform}/${process.arch}.`);
  }
  const variant = configuration === 'release' ? '_release' : '';
  return `libexec/${arch}-${os}/dmengine${variant}${os === 'win32' ? '.exe' : ''}`;
}

// One registry per MCP connection. Only a live ChildProcess handle can be signalled.
export class GameProcesses {
  private readonly active = new Map<number, { child: ChildProcess; game: GameOutput; input: GameInput }>();
  private readonly finished = new Map<number, GameOutput>();
  private closed = false;

  async start(projectRoot: string, bobJar: string, configuration: 'debug' | 'release'): Promise<GameOutput> {
    const project = await createPathResolver(projectRoot).resolveProjectPath('build/default/game.projectc');
    if (!project.data || !(await stat(project.data).catch(() => null))?.isFile()) {
      throw new Error('Missing build/default/game.projectc. Run defold_build or set build: true.');
    }
    const entry = engineEntry(configuration);
    const dir = await mkdtemp(join(tmpdir(), 'defold-mcp-engine-'));
    const command = join(dir, entry);
    const cleanup = () => rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((err: Error) => {
      logger.error('Unable to remove temporary engine', { error: err.message });
    });
    try {
      // Use only Bob's matching engine, never an executable supplied by the project.
      await exec('jar', ['xf', bobJar, entry], { cwd: dir, timeout: 20000 });
      await chmod(command, 0o700);
      if (this.closed) throw new Error('MCP session closed before launch.');
      const child = spawn(command, [project.data], { cwd: projectRoot, stdio: ['ignore', 'pipe', 'pipe'] });
      await once(child, 'spawn');
      if (!child.pid) throw new Error('Failed to start dmengine.');
      const processId = child.pid;
      const game: GameOutput = {
        processId, command, projectRoot, startTime: new Date(), status: 'running', output: '',
      };
      this.finished.delete(processId);
      const input = new GameInput(processId);
      this.active.set(processId, { child, game, input });
      child.once('exit', () => input.close());
      const append = (text: string) => { game.output = (game.output + text).slice(-MAX_OUTPUT); };
      child.stdout.setEncoding('utf8').on('data', append);
      child.stderr.setEncoding('utf8').on('data', append);
      child.on('error', (err) => append(`\nERROR:PROCESS: ${err.message}\n`));
      child.once('close', (code, signal) => {
        this.active.delete(processId);
        game.status = 'exited';
        game.exitCode = code;
        game.signal = signal;
        this.finished.set(processId, game);
        if (this.finished.size > MAX_FINISHED) this.finished.delete([...this.finished.keys()][0]);
        void cleanup();
      });
      if (this.closed) this.stop(processId);
      // Catch immediate startup failures (e.g. missing display) and collect initial Lua logs.
      await delay(500);
      return game;
    } catch (err) {
      await cleanup();
      throw err;
    }
  }

  get(processId: number): GameOutput | undefined {
    return this.active.get(processId)?.game ?? this.finished.get(processId);
  }

  list(): RunningProcess[] {
    return [...this.active.values()].map(({ game }) => ({
      processId: game.processId, command: game.command, projectRoot: game.projectRoot,
      startTime: game.startTime, status: game.status,
    }));
  }

  stop(processId: number): boolean {
    const proc = this.active.get(processId);
    if (!proc || proc.game.status !== 'running' || !proc.child.kill()) return false;
    proc.game.status = 'stopping';
    proc.input.close();
    setTimeout(() => {
      if (this.active.get(processId) === proc) proc.child.kill('SIGKILL');
    }, 2000).unref();
    return true;
  }

  input(processId: number): GameInput | undefined {
    const proc = this.active.get(processId);
    if (this.closed || !proc || proc.game.status !== 'running' || proc.child.exitCode !== null || proc.child.signalCode) {
      return undefined;
    }
    return proc.input;
  }

  async screenshot(processId: number): Promise<Buffer> {
    const proc = this.active.get(processId);
    if (!proc || proc.game.status !== 'running') throw new Error('Expected a running game started by defold_run.');
    return captureWindow(processId, () => this.active.get(processId) === proc && proc.game.status === 'running');
  }

  close(): void {
    this.closed = true;
    for (const pid of this.active.keys()) this.stop(pid);
  }
}
