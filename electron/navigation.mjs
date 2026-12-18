// What the desktop window may show. Plain Node with no Electron imports, so it can be unit-tested.
import { pathToFileURL } from 'node:url';

/**
 * Is this the app's own page? Every page in the window gets the file API from preload.cjs, so
 * nothing else may load there: not any local file, and not an address that only starts the same.
 * Windows paths ignore capitals, so these do too.
 */
/** @param {string} url @param {{ appFile: string, devUrl?: string }} where */
export function isAppPage(url, { appFile, devUrl }) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (devUrl) return target.origin === new URL(devUrl).origin;
  const app = pathToFileURL(appFile);
  return target.protocol === 'file:' && target.host === app.host && target.pathname.toLowerCase() === app.pathname.toLowerCase();
}
