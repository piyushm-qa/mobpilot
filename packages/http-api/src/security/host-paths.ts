import { extname, relative, resolve, isAbsolute } from 'node:path';
import { HttpError } from '../util';

/**
 * Some routes take a path on this computer (export a script project to a folder,
 * install or audit an APK file). Anyone holding the API token, including code the
 * agent writes, could otherwise point them anywhere. A path is accepted only when
 * it is inside MobPilot's workspace, or the user picked it in a native dialog
 * (the desktop app reports those through `isUserChosenPath`).
 */
export type HostPathPurpose = 'export-dir' | 'apk' | 'ipa' | 'app-build' | 'p12' | 'mobileprovision';

const EXTENSIONS: Partial<Record<HostPathPurpose, string[]>> = {
  apk: ['.apk'], ipa: ['.ipa'], 'app-build': ['.apk', '.ipa'], p12: ['.p12'], mobileprovision: ['.mobileprovision'],
};

/**
 * Signing files (the developer's certificate and profile) are accepted only when the user picked them in
 * the file picker: never from the workspace, where they don't belong and where agent-written files live.
 */
const PICKER_ONLY = new Set<HostPathPurpose>(['p12', 'mobileprovision']);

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
    const allowed = EXTENSIONS[purpose];
    if (allowed && !allowed.includes(extname(path).toLowerCase())) {
      throw new HttpError(400, PICKER_ONLY.has(purpose) ? `Choose a ${allowed.join(' or ')} file.` : `Only ${allowed.join(' or ')} files can be installed or audited.`);
    }
    if (isUserChosenPath?.(path) || (!PICKER_ONLY.has(purpose) && isInside(path, workspaceRoot))) return resolve(path);
    throw new HttpError(403, purpose === 'export-dir'
      ? 'Choose the export folder with the folder picker.'
      : PICKER_ONLY.has(purpose)
        ? 'Choose the certificate and the profile with the file picker.'
        : 'Choose the app file with the file picker (or upload it) first.');
  };
}
