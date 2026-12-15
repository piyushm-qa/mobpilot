import {
  PRIORITIES, bugSurface, bugTitleParts, commonBugTitle, composeBugTitle, findBug, isCommonBug, placeLabel, platformLabel, reopenStatus, similarBugs,
  type Bug, type BugDraft, type BugPlace, type BugRetest, type Priority, type Project, type Surface,
} from '@mobpilot/shared';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { HttpError } from '../util';
import { workingPass } from './passes';

/**
 * Common bugs: one problem seen in several places is one bug with a list of places, not one bug per place. The
 * agent adds a place when it reports the same problem again; the user can merge bugs that were filed separately.
 */

/** Saving, merging and splitting a project's bugs take turns, so two agents never file the same problem twice. */
export const bugLock = (pid: string): string => `bugs/${pid}`;

const MAX_PLACES = 100;

const worse = (a: Priority, b: Priority): Priority => (PRIORITIES.indexOf(b) < PRIORITIES.indexOf(a) ? b : a);
const worsePriority = (a: Priority | undefined, b: Priority | undefined): Priority | undefined => (a && b ? worse(a, b) : a ?? b);

/** A bug as a place: where it was found first, with its own evidence. */
function ownPlace(b: Bug): BugPlace {
  const module = b.module ?? bugTitleParts(b.title).module;
  return {
    id: newId('plc'),
    ...(module ? { module } : {}),
    ...(b.portal ? { portal: b.portal } : {}),
    ...(b.testCaseCode ? { testCaseCode: b.testCaseCode } : {}),
    attachments: b.attachments,
    ...(b.regions?.length ? { regions: b.regions } : b.region ? { regions: [b.region] } : {}),
    ...(b.environment ? { environment: b.environment } : {}),
    ...(b.sessionId ? { sessionId: b.sessionId } : {}),
    foundAt: b.createdAt, addedAt: b.createdAt,
  };
}

const placesOf = (b: Bug): BugPlace[] => (b.places?.length ? b.places : [ownPlace(b)]);

/** The place of a bug that is this screen already, if it has one. */
export function knownPlace(b: Bug, at: { module?: string; portal?: string }): BugPlace | undefined {
  const name = (m?: string): string => (m ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const mine = name(at.module);
  if (!mine) return undefined;
  return placesOf(b).find((x) => name(x.module) === mine && (!x.portal || !at.portal || x.portal === at.portal));
}

// ─── The agent reports a bug ─────────────────────────────────────────────────

/** Bugs the agent's finding may be the same problem as: on the same side (app or web), most alike first. */
export async function likelySame(ctx: ServerContext, project: Project, draft: { title: string; module?: string }, surface: Surface): Promise<Bug[]> {
  const bugs = (await ctx.store.bugs.list(project.id)).filter((b) => bugSurface(b, project) === surface);
  return similarBugs(draft, bugs).slice(0, 3).map((x) => x.bug);
}

/** What the agent is told when its finding looks like a bug that is already there. Nothing was saved. */
export function likelySameText(project: Project, bugs: Bug[]): string {
  const line = (b: Bug): string => {
    const places = placesOf(b).slice(0, 12).map((x) => placeLabel(x, project)).join('; ');
    return `- ${b.id}${b.status === 'closed' ? ' (closed: adding a place reopens it)' : ''}: "${b.title}". Found in: ${places}${placesOf(b).length > 12 ? '; …' : ''}.`;
  };
  return [
    `NOT SAVED YET: this looks like ${bugs.length === 1 ? 'a bug that is' : 'bugs that are'} already reported:`,
    ...bugs.map(line),
    'Decide, with the problem still on screen, and call report_bug again with the same fields plus:',
    `- \`sameAs: "${bugs[0]!.id}"\` when it is the same problem somewhere else (one fix by the developers would fix both). Name this screen in \`module\`. It is added to that bug as another place, with its own screenshot.`,
    '- `differs: "<why>"` when the cause is different. It is saved as a bug of its own.',
    'When the screen is in the list above, it is already reported: do not report it again.',
  ].join('\n');
}

/** The bug named in `sameAs`, checked: it exists and is on the same side. */
export async function sameBug(ctx: ServerContext, project: Project, id: string, surface: Surface): Promise<Bug> {
  const bug = findBug(await ctx.store.bugs.list(project.id), id.trim());
  if (!bug) throw new HttpError(422, `There is no bug ${id} in this project. Read the ids with get_bugs, or report it without sameAs.`);
  if (bugSurface(bug, project) !== surface) {
    throw new HttpError(422, `${bug.id} is ${surface === 'web' ? 'in the app and this one is on the web' : 'on the web and this one is in the app'}: they are different code. Report it on its own, with \`differs\`.`);
  }
  if ((bug.places?.length ?? 0) >= MAX_PLACES) throw new HttpError(422, `${bug.id} already lists ${MAX_PLACES} places, which is enough for the developers. Do not add more; carry on testing.`);
  return bug;
}

/** Adds the agent's finding to a bug as another place; a closed bug is open again. */
export async function addPlace(ctx: ServerContext, project: Project, bugId: string, draft: BugDraft, sessionId: string, note?: string): Promise<Bug> {
  const ts = now();
  const place: BugPlace = {
    id: newId('plc'),
    ...(draft.module ? { module: draft.module } : {}),
    ...(note || draft.note ? { note: [draft.note, note].filter(Boolean).join('\n') } : {}),
    ...(draft.portal ? { portal: draft.portal } : {}),
    ...(draft.testCaseCode ? { testCaseCode: draft.testCaseCode } : {}),
    attachments: [...new Set([draft.annotated, draft.screenshot, draft.video, ...draft.attachments].filter((x): x is string => !!x))].slice(0, 20),
    ...(draft.regions?.length ? { regions: draft.regions } : {}),
    ...(draft.environment ? { environment: draft.environment } : {}),
    sessionId, foundAt: ts, addedAt: ts,
  };
  const saved = await ctx.store.bugs.update(project.id, bugId, (c) => ({
    ...c,
    places: [...placesOf(c), place],
    title: isCommonBug(c) && !draft.commonTitle ? c.title : commonBugTitle(c.title, platformLabel(project, bugSurface(c, project)), project.env, draft.commonTitle),
    severity: worse(c.severity, draft.severity),
    ...(worsePriority(c.priority, draft.priority) ? { priority: worsePriority(c.priority, draft.priority) } : {}),
    status: c.status === 'closed' ? reopenStatus(c) : c.status,
  }));
  publish(ctx, saved);
  return saved;
}

/** A closed bug seen again on the screen it was on: it is open again, with the new screenshot. */
export async function reopenBug(ctx: ServerContext, project: Project, bugId: string): Promise<Bug> {
  const saved = await ctx.store.bugs.update(project.id, bugId, (c) => ({ ...c, status: c.status === 'closed' ? reopenStatus(c) : c.status }));
  publish(ctx, saved);
  return saved;
}

function publish(ctx: ServerContext, bug: Bug): void {
  ctx.bus.publish({ type: 'bug.updated', timestamp: now(), projectId: bug.projectId, bugId: bug.id, title: bug.title, status: bug.status });
}

// ─── The user merges and splits bugs ─────────────────────────────────────────

/** A pass keeps the ids of the bugs it retests, so they stay as they are until it ends. */
async function assertNoPass(ctx: ServerContext, pid: string): Promise<void> {
  const w = await workingPass(ctx, pid);
  if (w) throw new HttpError(409, `A ${w.pass.kind === 'retest' ? 'bug retest' : 'regression pass'} is running: wait for it to finish or stop it, then change the bugs it works on.`, { sessionId: w.session.id });
}

/**
 * Merges bugs into one common bug and returns it. The bug that already has a ticket is kept (else the one that
 * was a common bug, else the oldest); the others become its places, and full copies of all of them are kept so
 * the merge can be undone.
 */
export async function mergeBugs(ctx: ServerContext, pid: string, ids: string[], opts: { title?: string } = {}): Promise<Bug> {
  return ctx.store.lock.run(bugLock(pid), async () => {
    await assertNoPass(ctx, pid);
    const project = await ctx.store.getProject(pid);
    const byId = new Map((await ctx.store.bugs.list(pid)).map((b) => [b.id, b]));
    const bugs = [...new Set(ids)].map((id) => {
      const b = byId.get(id);
      if (!b) throw new HttpError(404, `bug ${id} not found`);
      return b;
    }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (bugs.length < 2) throw new HttpError(400, 'Select two or more bugs to merge.');
    if (new Set(bugs.map((b) => bugSurface(b, project))).size > 1) {
      throw new HttpError(400, 'Some of these bugs are in the app and some on the web. They are different code, so merge the two sides separately.');
    }
    const keep = bugs.find((b) => b.external) ?? bugs.find(isCommonBug) ?? bugs[0]!;
    const others = bugs.filter((b) => b !== keep);
    const ts = now();
    const places = [...placesOf(keep)];
    const retests: BugRetest[] = [...(keep.retests ?? [])];
    for (const b of others) {
      const own = placesOf(b);
      places.push(...own.map((x) => ({ ...x, fromBug: b.id, addedAt: ts, ...(b.external ? { external: b.external } : {}) })));
      retests.push(...(b.retests ?? []).map((r) => ({ ...r, placeId: r.placeId ?? own[0]!.id })));
    }
    if (places.length > MAX_PLACES) throw new HttpError(400, `A common bug can have at most ${MAX_PLACES} places (these make ${places.length}).`);
    const merged: Bug = {
      ...keep,
      title: commonBugTitle(keep.title, platformLabel(project, bugSurface(keep, project)), project.env, opts.title),
      places,
      severity: bugs.map((b) => b.severity).reduce(worse),
      priority: bugs.map((b) => b.priority ?? b.severity).reduce(worse),
      status: keep.status === 'closed' && bugs.some((b) => b.status !== 'closed') ? reopenStatus(keep) : keep.status,
      ...(retests.length ? { retests: retests.sort((a, b) => a.at.localeCompare(b.at)) } : {}),
      mergedFrom: [...(keep.mergedFrom?.some((x) => x.id === keep.id) ? keep.mergedFrom : [keep, ...(keep.mergedFrom ?? [])]), ...others],
      updatedAt: ts,
    };
    // The common bug first: if this stops halfway there is a bug too many, never one too few.
    await ctx.store.bugs.put(merged);
    for (const b of others) await ctx.store.bugs.remove(pid, b.id);
    publish(ctx, merged);
    return merged;
  });
}

/** The retests a place got after it joined the common bug, as the retests of a bug of its own. */
const laterRetests = (b: Bug, places: BugPlace[], own: boolean): BugRetest[] =>
  (b.retests ?? []).filter((r) => places.some((x) => r.placeId === x.id && r.at > x.addedAt)).map(({ placeId, ...r }) => (own ? r : { ...r, placeId }));

/** A bug's status after `retests`: closed when the last one says fixed, open again when it still fails. */
function statusAfter(b: Pick<Bug, 'status' | 'external'>, retests: BugRetest[]): Bug['status'] {
  const last = retests[retests.length - 1]?.result;
  return last === 'fixed' ? 'closed' : last === 'still-failing' ? (b.status === 'closed' ? reopenStatus(b) : b.status) : b.status;
}

/**
 * Takes places out of a common bug: the one given, or all but the first. A place that was a bug before it was
 * merged is that bug again, with the retests it had since; any other place becomes a new bug.
 */
export async function splitBug(ctx: ServerContext, pid: string, id: string, placeId?: string): Promise<{ bug: Bug; restored: Bug[] }> {
  return ctx.store.lock.run(bugLock(pid), async () => {
    await assertNoPass(ctx, pid);
    const [project, b] = await Promise.all([ctx.store.getProject(pid), ctx.store.bugs.get(pid, id)]);
    if (!isCommonBug(b)) throw new HttpError(400, 'This bug has only one place, so there is nothing to split.');
    const places = b.places!;
    const picked = placeId ? places.find((x) => x.id === placeId) : undefined;
    if (placeId && !picked) throw new HttpError(404, 'That place is not part of this bug any more.');
    if (picked && picked === places[0]) throw new HttpError(400, 'The first place is the bug itself: split off the other places instead.');
    // Places that were one bug leave together.
    const out = places.filter((x, i) => i > 0 && (!picked || x === picked || (!!picked.fromBug && x.fromBug === picked.fromBug)));
    const left = places.filter((x) => !out.includes(x));
    const platform = platformLabel(project, bugSurface(b, project));
    const { summary, env } = bugTitleParts(b.title);
    const ts = now();

    const restored: Bug[] = [];
    const groups = new Map<string, BugPlace[]>();
    for (const x of out) groups.set(x.fromBug ?? x.id, [...(groups.get(x.fromBug ?? x.id) ?? []), x]);
    for (const group of groups.values()) {
      const first = group[0]!;
      const copy = first.fromBug ? b.mergedFrom?.find((x) => x.id === first.fromBug) : undefined;
      const later = laterRetests(b, group, !copy || !isCommonBug(copy));
      if (copy) {
        const before: Bug = { ...copy, status: b.status === 'closed' ? 'closed' : copy.status };
        restored.push({ ...before, ...(later.length ? { retests: [...(copy.retests ?? []), ...later] } : {}), status: statusAfter(before, later), updatedAt: ts });
        continue;
      }
      const { places: _p, mergedFrom: _m, external: _e, region: _r, regions: _rs, module: _mod, portal: _po, testCaseCode: _t, note: _n, ...rest } = b;
      const status = b.status === 'filed' ? 'open' : b.status;
      restored.push({
        ...rest,
        id: newId('bug'),
        title: composeBugTitle(first.module, platform, env ?? project.env, summary),
        ...(first.module ? { module: first.module } : {}),
        ...(first.note ? { note: first.note } : {}),
        ...(first.portal ? { portal: first.portal } : {}),
        ...(first.testCaseCode ? { testCaseCode: first.testCaseCode } : {}),
        ...(first.regions?.length ? { region: first.regions[0], regions: first.regions } : {}),
        ...(first.sessionId ? { sessionId: first.sessionId } : {}),
        environment: first.environment ?? b.environment,
        attachments: first.attachments,
        retests: later,
        status: statusAfter({ status }, later),
        createdAt: first.foundAt, updatedAt: ts,
      });
    }

    const gone = new Set(out.map((x) => x.fromBug).filter(Boolean));
    const self = b.mergedFrom?.find((x) => x.id === b.id);
    const copies = (b.mergedFrom ?? []).filter((x) => !gone.has(x.id));
    const retests = (b.retests ?? []).filter((r) => !out.some((x) => x.id === r.placeId));
    let bug: Bug;
    if (left.length > 1) {
      const { mergedFrom: _m, ...rest } = b;
      bug = { ...rest, places: left, retests, ...(copies.some((x) => x.id !== b.id) ? { mergedFrom: copies } : {}), updatedAt: ts };
    } else {
      const { places: _p, mergedFrom: _m, ...rest } = b;
      // Back to what it was: its own title and severity, with any ticket or status change since.
      bug = {
        ...rest,
        title: self?.title ?? composeBugTitle(left[0]!.module, platform, env ?? project.env, summary),
        ...(self ? { severity: self.severity, priority: self.priority ?? self.severity } : {}),
        retests: retests.map(({ placeId: _x, ...r }) => r),
        updatedAt: ts,
      };
    }
    for (const x of restored) await ctx.store.bugs.put(x);
    await ctx.store.bugs.put(bug);
    for (const x of [...restored, bug]) publish(ctx, x);
    return { bug, restored };
  });
}
