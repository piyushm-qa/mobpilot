import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CreateOrgBody, OrgListResponse } from '../../contracts.js';
import { meta, requireUser } from '../auth/routes.js';
import type { AuthService } from '../auth/service.js';
import type { OrgService } from './service.js';

const OrgParams = z.object({ orgId: z.string().min(1).max(80) });

export function registerOrgRoutes(app: FastifyInstance, auth: AuthService, orgs: OrgService): void {
  const signedIn = { preHandler: requireUser(auth) };

  app.post('/cloud/v1/orgs', { ...signedIn, config: { rateLimit: { max: 20, timeWindow: 60 * 60 * 1000 } } }, async (req, reply) => {
    const body = CreateOrgBody.parse(req.body);
    const org = await orgs.create(req.auth!.userId, req.auth!.emailVerified, body, meta(req));
    return reply.code(201).send(org);
  });

  app.get('/cloud/v1/me/organizations', signedIn, async (req) => {
    return OrgListResponse.parse({ organizations: await orgs.listForUser(req.auth!.userId) });
  });

  app.get('/cloud/v1/orgs/:orgId', signedIn, async (req) => {
    const { orgId } = OrgParams.parse(req.params);
    return orgs.get(req.auth!.userId, orgId);
  });
}
