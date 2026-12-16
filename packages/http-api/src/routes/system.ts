import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { runChecks, runFix } from '@mobpilot/doctor';
import { setAndroidSdkRoot } from '@mobpilot/core-engine';
import { testClickUp, testJira } from '@mobpilot/integrations';
import { AGENT_HARNESSES, AGENT_IDS, AGENT_MODEL_PATTERN, ORCHESTRATOR_BOUNDS, choiceProblem, type AgentChoice, type AgentHarness, type AgentId } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { HttpError, parse } from '../util';
import { checkOutboundUrl } from '../security/outbound';

/** A model id or alias (empty = the program's default). It starts with a letter or digit, so it is never read as another CLI flag. */
const ModelId = z.string().max(100).regex(AGENT_MODEL_PATTERN, 'Enter a model ID like claude-opus-5-5, or an alias like opus');

const SettingsPatch = z.object({
  claudeBin: z.string().max(500).optional(),
  codexBin: z.string().max(500).optional(),
  androidHome: z.string().max(500).optional(),
  goIosPath: z.string().max(500).optional(),
  // Letters, digits, hyphens and periods, like every bundle ID (empty = Appium's default).
  wdaBundleId: z.string().max(155).regex(/^([A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)*)?$/, 'Enter a bundle ID like com.company.WebDriverAgentRunner.xctrunner').optional(),
  // A model id or alias (empty = the CLI's default). It starts with a letter or digit, so it is never read as another CLI flag.
  agentModel: ModelId.optional(),
  // Settings → Agent: the program and model of each agent sent; null puts one back on its default.
  agents: z.record(
    z.enum(AGENT_IDS as unknown as [AgentId, ...AgentId[]]),
    z.object({ harness: z.enum(AGENT_HARNESSES as unknown as [AgentHarness, ...AgentHarness[]]), model: ModelId }).strict().nullable(),
  ).optional(),
  phoneDriver: z.enum(['agent-device', 'adb']).optional(),
  webDriver: z.enum(['agent-browser', 'playwright']).optional(),
  appiumPort: z.number().int().min(1024).max(65535).optional(),
  onboardingDone: z.boolean().optional(),
  autoSaveBugs: z.boolean().optional(),
  memoryOff: z.boolean().optional(),
  clickup: z.object({ listId: z.string().max(100) }).optional(),
  // Settings → Orchestrator: agents at once, team-run default, when an agent counts as stuck.
  orchestrator: z.object({
    maxAgents: z.number().int().min(ORCHESTRATOR_BOUNDS.maxAgents.min).max(ORCHESTRATOR_BOUNDS.maxAgents.max).optional(),
    maxPerProject: z.number().int().min(ORCHESTRATOR_BOUNDS.maxPerProject.min).max(ORCHESTRATOR_BOUNDS.maxPerProject.max).optional(),
    parallelByDefault: z.boolean().optional(),
    stalledMinutes: z.number().int().min(ORCHESTRATOR_BOUNDS.stalledMinutes.min).max(ORCHESTRATOR_BOUNDS.stalledMinutes.max).optional(),
  }).strict().optional(),
  jira: z.object({
    // https only: the API token is sent to this address.
    baseUrl: z.string().url().refine((u) => u.startsWith('https://'), 'Jira site must start with https://').or(z.literal('')), email: z.string().max(200),
    projectKey: z.string().max(50), issueType: z.string().max(50),
  }).optional(),
}).strict();

export function registerSystemRoutes(app: FastifyInstance, ctx: ServerContext, version: string): void {
  app.get('/api/v1/health', async () => ({ status: 'ok', version }));

  app.get('/api/v1/system/doctor', async () => runChecks(await ctx.doctor()));

  app.post<{ Params: { id: string } }>('/api/v1/system/fix/:id', async (req) => {
    const r = await runFix(req.params.id, await ctx.doctor()).done;
    return r;
  });

  app.get('/api/v1/settings', async () => ctx.settings.get());

  app.put('/api/v1/settings', async (req) => {
    const patch = parse(SettingsPatch, req.body);
    const cur = await ctx.settings.get();
    const { clickup, jira, orchestrator, agents, ...rest } = patch;
    let chosen = cur.agents;
    if (agents) {
      chosen = { ...cur.agents };
      for (const [id, choice] of Object.entries(agents) as [AgentId, AgentChoice | null][]) {
        if (!choice) { delete chosen[id]; continue; }
        const problem = choiceProblem(id, choice);
        if (problem) throw new HttpError(400, problem);
        chosen[id] = choice;
      }
    }
    const next = await ctx.settings.update({
      ...rest,
      // Partial: the fields not sent keep their values.
      ...(orchestrator ? { orchestrator: { ...cur.orchestrator, ...orchestrator } } : {}),
      ...(agents ? { agents: chosen } : {}),
      ...(clickup ? { clickup: { ...clickup, hasToken: cur.clickup?.hasToken ?? false } } : {}),
      ...(jira ? { jira: { ...jira, hasToken: cur.jira?.hasToken ?? false } } : {}),
    });
    if (patch.androidHome !== undefined) setAndroidSdkRoot(patch.androidHome);
    return next;
  });

  app.put('/api/v1/settings/secrets/:name', async (req) => {
    const { name } = parse(z.object({ name: z.enum(['clickupToken', 'jiraToken', 'groqApiKey']) }), req.params);
    const { value } = parse(z.object({ value: z.string().max(500).nullable() }), req.body);
    await ctx.settings.setSecret(name, value);
    return ctx.settings.get();
  });

  app.post('/api/v1/integrations/:system/test', async (req) => {
    const { system } = parse(z.object({ system: z.enum(['clickup', 'jira']) }), req.params);
    const s = await ctx.settings.get();
    if (system === 'clickup') {
      const token = await ctx.settings.secret('clickupToken');
      if (!token || !s.clickup?.listId) return { ok: false, message: 'Add a ClickUp API token and list id first.' };
      try { return { ok: true, message: await testClickUp(token, s.clickup.listId, ctx.safeFetch) }; }
      catch (e) { return { ok: false, message: (e as Error).message }; }
    }
    const token = await ctx.settings.secret('jiraToken');
    if (!token || !s.jira?.baseUrl) return { ok: false, message: 'Add Jira site, email, API token and project key first.' };
    try { return { ok: true, message: await testJira({ ...s.jira, token }, ctx.safeFetch) }; }
    catch (e) { return { ok: false, message: (e as Error).message }; }
  });

  // Webhooks: generic JSON POST on run.finished / bug.created / device events.
  // Signing secrets and custom header values are never listed; the secret is shown once, on registration.
  app.get('/api/v1/webhooks', async () => (await ctx.webhooks.list()).map(({ secret: _s, headers, ...r }) => ({ ...r, headerNames: Object.keys(headers ?? {}) })));
  app.post('/api/v1/webhooks', async (req) => {
    const { url } = parse(z.object({ url: z.string().url().max(2000) }), req.body);
    checkOutboundUrl(url);
    return ctx.webhooks.register(url);
  });
  app.delete<{ Params: { id: string } }>('/api/v1/webhooks/:id', async (req) => ({ removed: await ctx.webhooks.remove(req.params.id) }));
}
