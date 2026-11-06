import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { BUG_ACTIONS, isEnvironmentError, type AgentQuestion, type Bug, type BugDraft, type BugRegion, type QuestionAnswer, type Surface } from '@mobpilot/shared';
import { findMatches, fromWdioSelector, nodeAtPath } from '@mobpilot/core-engine';
import { liveBrowser } from '@mobpilot/web-runner';
import { newId, now } from '@mobpilot/store';
import { annotatePng } from '../annotate';
import type { ServerContext } from '../context';
import { HttpError } from '../util';
import type { BugInput } from '../routes/qa';

export const ENV_BUG_REJECTION = 'Rejected: this describes a test-environment/tooling problem (Appium, ADB, device, runtime or script error), not a defect in the app under test. Do NOT report it as a bug or mark test cases failed — mark affected test cases "blocked" and tell the user what to fix.';

/** Where on the screen the bug is. Any one form is enough. */
export const Highlight = z.object({
  selector: z.string().max(2000).optional(),
  elementPath: z.string().regex(/^\d+(\.\d+)*$/).optional(),
  target: z.object({
    role: z.string().optional(), name: z.string().optional(), label: z.string().optional(), placeholder: z.string().optional(),
    text: z.string().optional(), testId: z.string().optional(), css: z.string().optional(), exact: z.boolean().optional(), nth: z.number().int().min(0).optional(),
  }).optional(),
  x: z.number().optional(), y: z.number().optional(), width: z.number().positive().optional(), height: z.number().positive().optional(),
  shape: z.enum(['rect', 'circle']).optional(),
});

type BugFields = z.infer<typeof BugInput>;

/** Saves a bug, filling in the environment line from the project/device. */
export async function createBug(ctx: ServerContext, projectId: string, b: BugFields & { sessionId?: string; deviceId?: string; surface?: Surface }): Promise<Bug> {
  const project = await ctx.store.getProject(projectId);
  let environment = b.environment ?? '';
  if (!environment) {
    if (project.platform === 'web' || b.surface === 'web') environment = `Web · ${project.startUrl ?? ''} · Chromium (Playwright) · ${project.env}`;
    else if (b.deviceId) {
      const d = await ctx.engine.getDevice(b.deviceId).catch(() => null);
      environment = d ? `${d.manufacturer} ${d.model} · Android ${d.androidVersion} (API ${d.apiLevel}) · ${project.appPackage ?? ''} · ${project.env}` : `${b.deviceId} · ${project.env}`;
    } else environment = `${project.appPackage ?? ''} · ${project.env}`;
  }
  const { deviceId: _d, surface: _s, ...rest } = b;
  const ts = now();
  const bug: Bug = { ...rest, priority: rest.priority ?? rest.severity, environment, id: newId('bug'), projectId, createdAt: ts, updatedAt: ts };
  await ctx.store.bugs.put(bug);
  ctx.bus.publish({ type: 'bug.created', timestamp: ts, projectId, bugId: bug.id, title: bug.title, severity: bug.severity });
  return bug;
}

/** UI-looking problems get a box; behaviour problems get a circle — unless the agent chose. */
function defaultShape(category: BugDraft['category']): BugRegion['shape'] {
  return category === 'UI' || category === 'Content' || category === 'Accessibility' ? 'rect' : 'circle';
}

async function resolveRegion(ctx: ServerContext, platform: 'android' | 'web', projectId: string, deviceId: string | undefined, h: z.infer<typeof Highlight>): Promise<Omit<BugRegion, 'shape'> | undefined> {
  if (h.x !== undefined && h.y !== undefined && h.width && h.height) return { x: h.x, y: h.y, width: h.width, height: h.height };
  if (platform === 'web') {
    if (!h.target) return undefined;
    return (await liveBrowser(projectId).boundingBox(h.target).catch(() => null)) ?? undefined;
  }
  if (!deviceId || (!h.selector && !h.elementPath)) return undefined;
  const tree = await ctx.engine.uiTree(deviceId);
  if (h.elementPath) return nodeAtPath(tree, h.elementPath)?.bounds;
  const parsed = fromWdioSelector(h.selector!);
  return parsed ? findMatches(tree, parsed.strategy, parsed.value)?.[0]?.node.bounds : undefined;
}

/**
 * Turns the agent's finding into a draft for review: captures the screen now,
 * locates the element in question and draws the red dotted highlight.
 */
export async function prepareBugDraft(
  ctx: ServerContext,
  input: { projectId: string; deviceId?: string; surface?: Surface; highlight?: z.infer<typeof Highlight>; video?: string; screenshot?: string } & Omit<BugDraft, 'screenshot' | 'annotated' | 'region' | 'video' | 'deviceId'>,
): Promise<BugDraft> {
  if (isEnvironmentError(`${input.title}\n${input.actual}\n${input.description}`)) throw new HttpError(422, ENV_BUG_REJECTION);
  const project = await ctx.store.getProject(input.projectId);
  // An Android project with a web panel can report bugs on either screen.
  const platform = input.surface === 'web' ? 'web' : input.surface === 'app' ? 'android' : project.platform;
  const label = input.title.slice(0, 120);

  let png: Buffer | undefined;
  let screenshot = input.screenshot;
  if (screenshot) {
    const a = await ctx.store.artifacts.find(input.projectId, screenshot);
    if (!a) throw new HttpError(400, `screenshot artifact ${screenshot} not found`);
    png = await readFile(ctx.store.artifactPath(a));
  } else {
    png = platform === 'web'
      ? await liveBrowser(input.projectId).screenshot('png').catch(() => undefined)
      : input.deviceId ? await ctx.engine.screenshot(input.deviceId).catch(() => undefined) : undefined;
    if (png) screenshot = (await ctx.store.saveArtifact(input.projectId, 'screenshot', png, { ext: 'png', mime: 'image/png', label: `Bug: ${label}` })).id;
  }

  let region: BugRegion | undefined;
  let annotated: string | undefined;
  if (input.highlight && png) {
    const r = await resolveRegion(ctx, platform, input.projectId, input.deviceId, input.highlight).catch(() => undefined);
    if (r) {
      region = { ...r, shape: input.highlight.shape ?? defaultShape(input.category) };
      try {
        const out = annotatePng(png, region);
        annotated = (await ctx.store.saveArtifact(input.projectId, 'screenshot', out, { ext: 'png', mime: 'image/png', label: `Bug (highlighted): ${label}` })).id;
      } catch { /* unusual PNG format — the UI still draws the highlight */ }
    }
  }
  const { projectId: _p, highlight: _h, ...fields } = input;
  return { ...fields, screenshot, annotated, region, video: input.video };
}

/** Applies the user's decision on a bug review; returns the saved bug id, if any. */
export async function resolveBugReview(ctx: ServerContext, projectId: string, q: AgentQuestion, choice: string, notes?: string): Promise<string | undefined> {
  if (!q.bug || choice === BUG_ACTIONS.discard) return undefined;
  const d = q.bug;
  const attachments = [d.annotated, d.screenshot, d.video, ...d.attachments].filter((x): x is string => !!x);
  const bug = await createBug(ctx, projectId, {
    title: d.title,
    description: notes ? `${d.description}\n\nTester note: ${notes}` : d.description,
    category: d.category,
    region: d.region,
    severity: d.severity,
    priority: d.priority,
    reproducibility: d.reproducibility,
    preconditions: d.preconditions,
    testData: d.testData,
    steps: d.steps,
    expected: d.expected,
    actual: d.actual,
    testCaseCode: d.testCaseCode,
    attachments: [...new Set(attachments)].slice(0, 20),
    status: 'open',
    sessionId: q.sessionId,
    deviceId: d.deviceId,
    surface: d.surface,
  });
  return bug.id;
}

/** What the agent is told after the user reviewed its bug. */
export function bugReviewText(a: QuestionAnswer | null): string {
  if (a === null) return 'The user did not review the bug (the session was stopped). Stop now.';
  const choice = a.selected[0];
  const note = a.text ? ` Tester note: ${a.text}` : '';
  if (choice === BUG_ACTIONS.discard) return `The user says this is NOT a bug — it was not saved.${note} Do not report it again; continue with the plan.`;
  if (choice === BUG_ACTIONS.stop) return `Bug saved (${a.bugId}). The user ended the testing session — stop now and give a two-line summary.`;
  return `Bug saved (${a.bugId}).${note} Continue testing the remaining cases.`;
}
