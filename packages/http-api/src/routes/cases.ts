import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { CleanupInput, ProposalInput, TestCaseInput, caseProposal, cleanupProposal, saveAgentCases } from '../services/testcases';
import { parse } from '../util';

/** The agent's test cases: titles the user approves first, saving them, and what a clean-up would remove. */
export function registerCaseRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { agents } = ctx;

  /** `propose_test_cases`: the user approves the titles (the agent polls the answer like /mcp/ask). */
  app.post('/api/v1/mcp/cases/propose', async (req) => {
    const b = parse(ProposalInput, req.body);
    agents.bind(b.sessionId, b.projectId);
    const cases = await caseProposal(ctx, b);
    const modules = new Set(cases.cases.map((c) => c.module)).size;
    const n = cases.cases.length;
    const q = agents.questions.ask({
      sessionId: b.sessionId, kind: 'cases', header: 'Test cases',
      question: `${n} test case${n === 1 ? '' : 's'} in ${modules} module${modules === 1 ? '' : 's'}`, cases, allowFreeText: true,
    });
    return { questionId: q.id };
  });

  /** `save_test_cases`: new cases must be on the approved list, and none may repeat a saved one. */
  app.post('/api/v1/mcp/testcases', async (req) => {
    const b = parse(z.object({ projectId: z.string(), sessionId: z.string(), cases: z.array(TestCaseInput).min(1).max(100) }), req.body);
    const { saved, text } = await saveAgentCases(ctx, b.projectId, b.sessionId, b.cases);
    return { saved: saved.map((c) => c.code), text };
  });

  /** `propose_cleanup`: what a clean-up would remove; the user ticks, MobPilot removes. */
  app.post('/api/v1/mcp/cases/cleanup', async (req) => {
    const b = parse(CleanupInput, req.body);
    agents.bind(b.sessionId, b.projectId);
    const { items, total, unknown } = await cleanupProposal(ctx, b);
    const going = items.filter((i) => !i.kept);
    const missing = unknown.length ? ` No test case has the code ${unknown.slice(0, 10).join(', ')}.` : '';
    if (!going.length) {
      return { text: `Nothing to ask the user.${missing}${items.length ? ` These have to stay: ${items.slice(0, 20).map((i) => `${i.code} (${i.kept})`).join(', ')}.` : ''}` };
    }
    const q = agents.questions.ask({
      sessionId: b.sessionId, kind: 'cleanup', header: 'Clean up test cases',
      question: `Remove ${going.length} of ${total} test cases`, cleanup: { total, items, ...(b.note?.trim() ? { note: b.note.trim() } : {}) }, allowFreeText: true,
    });
    return { questionId: q.id };
  });
}
