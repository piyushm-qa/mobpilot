import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ACCOUNT_ID_PATTERN, ACCOUNT_STRATEGIES, AGENT_HARNESSES, type AccountStrategy, type AccountTestView, type AgentHarness } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { HttpError, parse } from '../util';

const Harness = z.enum(AGENT_HARNESSES as unknown as [AgentHarness, ...AgentHarness[]]);
const AccountId = z.string().regex(ACCOUNT_ID_PATTERN, 'Unknown account');
const Name = z.string().trim().min(1).max(40);

/**
 * Settings → Agent's accounts: the list and its order, sign-ins in the browser, keys. Keys and codes travel only in
 * request bodies (the API log keeps URLs), and no answer ever holds more of a key than its last 4 characters.
 */
export function registerAccountRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const accounts = ctx.accounts;
  const list = () => accounts.list();

  app.get<{ Querystring: { fresh?: string } }>('/api/v1/agents/accounts', async (req) => accounts.list(req.query.fresh === '1'));

  app.post('/api/v1/agents/accounts/sign-in', async (req) => {
    const b = parse(z.object({
      harness: Harness,
      way: z.enum(['code', 'link', 'claudeai', 'console']),
      name: Name.optional(),
      accountId: AccountId.optional(),
    }).strict(), req.body);
    return accounts.startSignIn(b.harness, b.way, { ...(b.name ? { name: b.name } : {}), ...(b.accountId ? { accountId: b.accountId } : {}) });
  });

  app.get<{ Params: { id: string } }>('/api/v1/agents/accounts/sign-in/:id', async (req) => {
    const found = accounts.signIn(req.params.id);
    if (!found) throw new HttpError(404, 'That sign-in has ended. Start it again.');
    return found;
  });

  app.post<{ Params: { id: string } }>('/api/v1/agents/accounts/sign-in/:id/code', async (req) => {
    // Claude's codes are long ("<code>#<state>"); nothing in them is ever logged.
    const { code } = parse(z.object({ code: z.string().trim().min(4).max(2000).regex(/^\S+$/, 'Paste the code without spaces') }).strict(), req.body);
    return accounts.sendCode(req.params.id, code);
  });

  app.delete<{ Params: { id: string } }>('/api/v1/agents/accounts/sign-in/:id', async (req) => accounts.cancelSignIn(req.params.id));

  app.post('/api/v1/agents/accounts/key', async (req) => {
    const b = parse(z.object({
      harness: Harness,
      key: z.string().trim().min(20, 'That is too short for a key').max(500).regex(/^\S+$/, 'Paste the key without spaces'),
      name: Name.optional(),
    }).strict(), req.body);
    return accounts.addKey(b.harness, b.key, b.name);
  });

  app.post('/api/v1/agents/accounts/pc', async (req) => {
    const { harness } = parse(z.object({ harness: Harness }).strict(), req.body);
    await accounts.addPc(harness);
    return list();
  });

  // How the program's new conversations are spread over its accounts.
  app.put('/api/v1/agents/accounts/strategy', async (req) => {
    const b = parse(z.object({ harness: Harness, strategy: z.enum(ACCOUNT_STRATEGIES as unknown as [AccountStrategy, ...AccountStrategy[]]) }).strict(), req.body);
    await accounts.setStrategy(b.harness, b.strategy);
    return list();
  });

  app.put('/api/v1/agents/accounts/order', async (req) => {
    const b = parse(z.object({ harness: Harness, ids: z.array(AccountId).min(1).max(20) }).strict(), req.body);
    await accounts.reorder(b.harness, b.ids);
    return list();
  });

  app.patch<{ Params: { id: string } }>('/api/v1/agents/accounts/:id', async (req) => {
    const id = parse(AccountId, req.params.id);
    // `clearLimit`: "Try now" on an account at its limit.
    const b = parse(z.object({ name: Name.optional(), clearLimit: z.literal(true).optional() }).strict(), req.body);
    if (b.name) await accounts.rename(id, b.name);
    if (b.clearLimit) await accounts.clearLimit(id);
    return list();
  });

  // "Test": is it signed in, and how much of its limits is used. Uses no model quota.
  app.post<{ Params: { id: string } }>('/api/v1/agents/accounts/:id/test', async (req): Promise<AccountTestView> => {
    const account = await accounts.test(parse(AccountId, req.params.id));
    return { account, accounts: await list() };
  });

  app.delete<{ Params: { id: string } }>('/api/v1/agents/accounts/:id', async (req) => {
    await accounts.remove(parse(AccountId, req.params.id));
    return list();
  });
}
