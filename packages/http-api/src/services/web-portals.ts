import { projectWebTabs, resolveWebTab, type Project, type WebTab } from '@mobpilot/shared';
import { liveBrowser, type LiveBrowser } from '@mobpilot/web-runner';
import type { ServerContext } from '../context';
import { HttpError } from '../util';

/**
 * Each web URL of a project (web app, admin panel…) is a portal with a live browser of its own. These helpers
 * decide which portal a call is about and whether the caller may drive it.
 */

/** Per project: the portal used last (the Studio shows it and calls that name none go to it). */
const current = new Map<string, string>();
/** Per agent session: the portal it used last, its default when a call names none. */
const lastBySession = new Map<string, string>();

/** The project portal `tab` names (key or name), or a 400 that lists the project's portals. */
export function needTab(project: Project, tab: string): WebTab {
  const t = resolveWebTab(project, tab);
  if (t) return t;
  const tabs = projectWebTabs(project).map((w) => `${w.key} (${w.name})`).join(', ');
  throw new HttpError(400, `This project has no web tab "${tab}". Its tabs: ${tabs || 'none (add a web URL to the project)'}.`);
}

/** Who is calling: an agent session (the MCP server labels its calls) or the user (no label). */
export interface Caller {
  sessionId?: string;
  role?: 'lead' | 'member';
  /** A team member's own portal. */
  boundTab?: string;
  title?: string;
}

const callers = new Map<string, Caller>();

/**
 * The caller of a request. The session header is a label, not authentication: every session and the UI share
 * one token, so the checks it drives guard against an agent's mistakes, not against an attacker.
 */
export async function callerOf(ctx: ServerContext, req: { headers: Record<string, unknown> }, projectId: string): Promise<Caller> {
  const raw = req.headers['x-mobpilot-session'];
  const sessionId = typeof raw === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : undefined;
  if (!sessionId) return {};
  const hit = callers.get(sessionId);
  if (hit) return hit;
  const s = await ctx.store.sessions.find(projectId, sessionId).catch(() => undefined);
  const caller: Caller = {
    sessionId,
    ...(s?.role ? { role: s.role } : {}),
    ...(s?.surface?.kind === 'web' ? { boundTab: s.surface.tab } : {}),
    ...(s?.title ? { title: s.title } : {}),
  };
  if (s) callers.set(sessionId, caller);
  return caller;
}

/**
 * Which portal a call is about: the one it names, else the caller's own portal (a team member), else the
 * portal the caller used last, else the one used last in the project, else the first.
 */
export function resolvePortal(project: Project, tab?: string, caller: Caller = {}): WebTab | undefined {
  if (tab) return needTab(project, tab);
  const tabs = projectWebTabs(project);
  const pick = (k?: string) => (k ? tabs.find((t) => t.key === k) : undefined);
  return pick(caller.boundTab)
    ?? pick(caller.sessionId ? lastBySession.get(caller.sessionId) : undefined)
    ?? pick(current.get(project.id))
    ?? tabs[0];
}

/** Remembers the portal a call used, for the project and the calling session. */
export function notePortal(projectId: string, key: string | undefined, sessionId?: string): void {
  if (!key) return;
  current.set(projectId, key);
  if (sessionId) lastBySession.set(sessionId, key);
}

/** The portal used last in the project (the Studio's), else the first. */
export function currentPortal(project: Project): WebTab | undefined {
  return resolvePortal(project);
}

/** The key of the portal used last in a project, without reading the project. */
export const currentPortalKey = (projectId: string): string | undefined => current.get(projectId);

/** Forgets a project's portal choices (its browsers closed or its URLs changed). */
export function forgetPortals(projectId: string): void {
  current.delete(projectId);
}

/** A portal's live browser, started on the portal's address the first time. */
export async function openPortal(project: Project, tab: WebTab | undefined): Promise<LiveBrowser> {
  const b = liveBrowser(project.id, tab?.key);
  if (!b.isRunning() || !b.activeTabKey()) await b.ensure(tab?.url ?? project.startUrl, tab?.key);
  return b;
}

/**
 * Refuses a call that would drive a portal its caller must not drive: a team run's lead (it plans and follows
 * its agents), a member outside its own portal, or any agent on a portal another working agent holds.
 * The user's own calls (the Studio) are never refused.
 */
export async function assertMayDrive(ctx: ServerContext, caller: Caller, project: Project, tab: WebTab | undefined): Promise<void> {
  if (!caller.sessionId || !tab) return;
  if (caller.role === 'lead') {
    throw new HttpError(403, "A team run's lead plans and follows its agents; it doesn't drive the portals. Give the work to the agent of that portal.");
  }
  if (caller.boundTab && caller.boundTab !== tab.key) {
    const mine = projectWebTabs(project).find((t) => t.key === caller.boundTab)?.name ?? caller.boundTab;
    throw new HttpError(409, `You test the ${mine} only. ${tab.name} has its own agent in this run: hand the check to it with send_handoff.`);
  }
  const holder = ctx.orchestrator.locks.holder(`web:${project.id}:${tab.key}`);
  if (holder && holder.sessionId !== caller.sessionId) {
    const other = await ctx.store.sessions.find(holder.projectId, holder.sessionId).catch(() => undefined);
    throw new HttpError(409, `${tab.name} is being tested by ${other ? `"${other.title}"` : 'another agent'} right now. Hand the check off to that agent instead (send_handoff), or wait for it to finish.`);
  }
}
