import { extname, isAbsolute, relative, resolve } from 'node:path';
import { DOC_EXTENSIONS } from '@mobpilot/shared';

/**
 * Rules for the desktop IPC helpers. The renderer is sandboxed, but anything it
 * passes to the main process is still untrusted input: a compromised page (or a
 * malicious link rendered in agent chat) must not be able to open executables,
 * run arbitrary files or reach other folders through these helpers.
 */

const key = (p: string, platform = process.platform): string => {
  const r = resolve(p);
  return platform === 'win32' ? r.toLowerCase() : r;
};

export function isInside(child: string, root: string, platform = process.platform): boolean {
  const rel = relative(key(root, platform), key(child, platform));
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel));
}

/** Paths the user picked in a native open dialog this session. */
export class PathGrants {
  private readonly granted = new Set<string>();
  constructor(private readonly platform = process.platform) {}
  grant(p: string | undefined | null): string | null {
    if (p) this.granted.add(key(p, this.platform));
    return p ?? null;
  }
  has(p: string): boolean {
    return this.granted.has(key(p, this.platform));
  }
}

const OPENABLE = new Set<string>(DOC_EXTENSIONS);

/** `open-path`: only uploaded document types inside the workspace (never executables). */
export function canOpenPath(p: string, workspaceRoot: string): boolean {
  return typeof p === 'string' && isAbsolute(p) && isInside(p, workspaceRoot) && OPENABLE.has(extname(p).toLowerCase());
}

/** `show-item`: reveal inside the workspace or a location the user picked. */
export function canShowItem(p: string, workspaceRoot: string, grants: PathGrants): boolean {
  return typeof p === 'string' && isAbsolute(p) && (isInside(p, workspaceRoot) || grants.has(p));
}

/** `open-trace`: Playwright trace zips stored in the workspace. */
export function canOpenTrace(p: string, workspaceRoot: string): boolean {
  return typeof p === 'string' && isAbsolute(p) && isInside(p, workspaceRoot) && extname(p).toLowerCase() === '.zip';
}

/** External links: https anywhere; plain http only to MobPilot's own local API (run reports). */
export function canOpenExternal(url: string, apiBase: string | undefined): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && !!apiBase && url.startsWith(`${apiBase.replace(/\/$/, '')}/`);
}

/** In-window navigation stays on the app itself. */
export function canNavigate(url: string, appUrl: string | undefined): boolean {
  if (appUrl) return url.startsWith(appUrl);
  return url.startsWith('file://');
}

/** Permission prompts from web content: everything is denied except clipboard writes and fullscreen. */
export const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

/**
 * The permission handler's decision. Besides ALLOWED_PERMISSIONS, the app's own page may use the
 * microphone (voice input in the message boxes); never the camera, the screen, or any other page.
 */
export function allowPermission(permission: string, details: { mediaTypes?: string[]; requestingUrl?: string }, appUrl: string | undefined): boolean {
  if (ALLOWED_PERMISSIONS.has(permission)) return true;
  if (permission !== 'media') return false;
  const types = details.mediaTypes ?? [];
  return types.length > 0 && types.every((t) => t === 'audio') && typeof details.requestingUrl === 'string' && canNavigate(details.requestingUrl, appUrl);
}
