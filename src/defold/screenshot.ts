import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export async function findWindow(pid: number, signal?: AbortSignal): Promise<string | undefined> {
  const { stdout } = await exec('xprop', ['-root', '_NET_CLIENT_LIST_STACKING'], { timeout: 2000, signal });
  const ids = stdout.match(/0x[0-9a-f]+/gi) ?? [];
  for (const id of ids.reverse()) {
    // A window may disappear between enumeration and lookup.
    signal?.throwIfAborted();
    const props = await exec('xprop', ['-id', id, '_NET_WM_PID'], { timeout: 1000, signal }).catch(() => null);
    if (props?.stdout.trim() === `_NET_WM_PID(CARDINAL) = ${pid}`) return id;
  }
  return undefined;
}

export async function captureWindow(pid: number, isRunning: () => boolean): Promise<Buffer> {
  if (process.platform !== 'linux' || !process.env.DISPLAY) {
    throw new Error('Screenshots require Linux with an X11/XWayland display, xprop and ImageMagick import.');
  }
  const deadline = Date.now() + 3000;
  while (isRunning() && Date.now() < deadline) {
    const id = await findWindow(pid);
    if (id && isRunning()) {
      // Never use the root window, an interactive picker or a client-supplied window ID.
      const { stdout } = await exec('import', ['-silent', '-window', id, 'png:-'], {
        encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 5000,
      });
      if (!isRunning()) break;
      return stdout;
    }
    await delay(150);
  }
  throw new Error(`No visible X11 window found for dmengine ${pid}. Check defold_get_process_output.`);
}
