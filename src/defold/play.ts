import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { PlayStep } from '../tools/play.js';
import { findWindow } from './screenshot.js';

interface Progress {
  completedSteps: number;
  failedStepIndex?: number;
  reason?: string;
}

const helper = fileURLToPath(new URL('../../scripts/x11_play.py', import.meta.url));

async function playWindow(pid: number, steps: PlayStep[], signal: AbortSignal): Promise<Progress> {
  signal.throwIfAborted();
  if (process.platform !== 'linux' || !process.env.DISPLAY) {
    throw new Error('Game input requires Linux X11/XWayland, xprop and Python 3 with python-xlib.');
  }
  const id = await findWindow(pid, signal);
  signal.throwIfAborted();
  if (!id) throw new Error(`No X11 window found for dmengine ${pid}.`);
  return new Promise((resolve, reject) => {
    // EOF requests cleanup, including when the MCP parent unexpectedly disappears.
    // Do not let execFile kill the helper in the middle of a press.
    const child = execFile('python3', [helper, String(pid), id, JSON.stringify(steps)], (err, stdout, stderr) => {
      signal.removeEventListener('abort', cancel);
      clearTimeout(watchdog);
      if (err) return reject(new Error(stderr.trim() || err.message));
      try {
        const progress = JSON.parse(stdout) as Progress;
        if (signal.aborted) progress.reason = signal.reason instanceof Error ? signal.reason.message : 'Input cancelled.';
        resolve(progress);
      } catch (err) {
        reject(err);
      }
    });
    let watchdog: NodeJS.Timeout | undefined;
    const cancel = () => {
      child.stdin?.end();
      watchdog = setTimeout(() => child.kill('SIGKILL'), 1500).unref();
    };
    signal.addEventListener('abort', cancel, { once: true });
  });
}

// One queue per live child, not per numeric PID. Hold the slot through release/cleanup.
export class GameInput {
  private tail = Promise.resolve();
  private readonly lifetime = new AbortController();

  constructor(private readonly pid: number) {}

  close(): void {
    this.lifetime.abort(new Error('Game stopped.'));
  }

  play(steps: PlayStep[], request: AbortSignal): Promise<Progress> {
    const signal = AbortSignal.any([request, this.lifetime.signal, AbortSignal.timeout(40000)]);
    const run = this.tail.then(() => playWindow(this.pid, steps, signal));
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }
}
