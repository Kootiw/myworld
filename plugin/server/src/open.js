/** Open a link in the default browser of this computer. Returns false where there is none (servers, containers). */
import { spawn } from 'node:child_process';

export function openBrowser(url) {
  if (process.env.MYWORLD_NO_BROWSER) return false;
  const plat = process.platform;
  let cmd;
  let args;
  if (plat === 'darwin') [cmd, args] = ['open', [url]];
  else if (plat === 'win32') [cmd, args] = ['cmd', ['/c', 'start', '', url.replace(/&/g, '^&')]];
  else {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
    [cmd, args] = ['xdg-open', [url]];
  }
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
