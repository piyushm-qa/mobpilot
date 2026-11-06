import { extname, relative, resolve, isAbsolute } from 'node:path';
import { HttpError } from '../util';

/**
 * Some routes take a path on this computer (export a script project to a folder,
 * install or audit an APK file). Anyone holding the API token, including code the
 * agent writes, could otherwise point them anywhere. A path is accepted only when
 * it is inside MobPilot's workspace, or the user picked it in a native dialog
 * (the desktop app reports those through `isUserChosenPath`).
 */
export type HostPathPurpose = 'export-dir' | 'apk';

const norm = (p: string): string => {
  const r = resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

export function isInside(child: string, root: string): boolean {
  const rel = relative(norm(root), norm(child));
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel));
}

export function makeHostPathCheck(workspaceRoot: string, isUserChosenPath?: (p: string) => boolean) {
  return (path: string, purpose: HostPathPurpose): string => {
    if (!isAbsolute(path)) throw new HttpError(400, 'An absolute path is required.');
    if (purpose === 'apk' && extname(path).toLowerCase() !== '.apk') throw new HttpError(400, 'Only .apk files can be installed or audited.');
    if (isInside(path, workspaceRoot) || isUserChosenPath?.(path)) return resolve(path);
    throw new HttpError(403, purpose === 'export-dir'
      ? 'Choose the export folder with the folder picker.'
      : 'Choose the APK with the file picker (or upload it) first.');
  };
}
