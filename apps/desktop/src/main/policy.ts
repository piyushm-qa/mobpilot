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

// ─── The office server's address (signing in) ────────────────────────────────

const PRIVATE_V4 = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^127\./];

/** A host on this computer or the office network: a private address, a one-word name or a .local name. */
function isOfficeHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return PRIVATE_V4.some((r) => r.test(h));
  if (h.startsWith('[')) return h === '[::1]' || /^\[f[cd][0-9a-f]{0,2}:/.test(h) || /^\[fe[89ab][0-9a-f]?:/.test(h);
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.local)?$/.test(h) && !/^\d+$/.test(h);
}

/**
 * The address typed on the sign-in screen, as its origin (`http://192.168.1.20:8790`), or why it can't be used.
 * https anywhere; plain http only to this computer or the office network, so a password never crosses the
 * internet unencrypted. Only a scheme, a host and a port: no name, password, path or query.
 */
export function serverAddress(input: string): { ok: true; url: string } | { ok: false; problem: string } {
  const text = input.trim();
  if (!text) return { ok: false, problem: 'Enter the server address your admin gave you, like http://192.168.1.20:8790' };
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    return { ok: false, problem: 'This is not an address. It looks like http://192.168.1.20:8790' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, problem: 'The address starts with http:// or https://' };
  if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) {
    return { ok: false, problem: 'Enter only the address and port, like http://192.168.1.20:8790' };
  }
  if (u.protocol === 'http:' && !isOfficeHost(u.hostname)) {
    return { ok: false, problem: 'Plain http works only on the office network. For a server on the internet, use https://' };
  }
  return { ok: true, url: u.origin };
}

/** The office server's own pages (the download page, password reset) may open in the browser. */
export function isServerPage(url: string, server: string): boolean {
  if (!server) return false;
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.origin === new URL(server).origin && !u.username && !u.password;
  } catch {
    return false;
  }
}
