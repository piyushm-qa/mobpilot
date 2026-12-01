import { z } from 'zod';

/**
 * Request and response schemas for the routes in this service.
 * The API validates requests with them and the tests validate responses with them
 * (schema as contract). They move to packages/cloud-contracts when the portal needs them.
 */

const email = z.string().trim().min(3).max(254).email();
const password = z.string().min(1).max(128);

export const SignupBody = z.object({
  name: z.string().trim().min(1).max(100),
  email,
  password,
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms to continue' }) }),
}).strict();

export const TokenBody = z.object({ token: z.string().min(20).max(200) }).strict();
export const EmailBody = z.object({ email }).strict();
export const ResetConfirmBody = z.object({ token: z.string().min(20).max(200), password }).strict();

export const LoginBody = z.object({
  email,
  password,
  client: z.enum(['web', 'desktop']).default('web'),
  deviceName: z.string().trim().max(100).optional(),
}).strict();

export const DesktopRefreshBody = z.object({ refreshToken: z.string().min(20).max(200) }).strict();

export const CreateOrgBody = z.object({
  name: z.string().trim().min(2).max(80),
  timeZone: z.string().trim().min(1).max(64).optional(),
}).strict();

// ---------- responses ----------

export const AcceptedResponse = z.object({ status: z.literal('accepted') }).strict();
export const OkResponse = z.object({ ok: z.literal(true) }).strict();

export const UserResponse = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  timeZone: z.string(),
  emailVerified: z.boolean(),
  lastOrgId: z.string().nullable(),
  createdAt: z.string(),
}).strict();

export const SessionResponse = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
  user: UserResponse,
  /** Only for the desktop client. Web clients get it as an httpOnly cookie instead. */
  refreshToken: z.string().optional(),
}).strict();

export const RefreshResponse = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
  refreshToken: z.string().optional(),
}).strict();

export const OrgResponse = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  timeZone: z.string(),
  status: z.enum(['trial', 'active', 'past_due', 'read_only', 'suspended', 'deleted']),
  trialEndsAt: z.string().nullable(),
  trialDaysLeft: z.number().int().nullable(),
  role: z.enum(['owner', 'admin', 'qa_lead', 'qa_tester', 'viewer']),
  createdAt: z.string(),
}).strict();

export const OrgListResponse = z.object({ organizations: z.array(OrgResponse) }).strict();

export const ErrorResponse = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.unknown().optional(),
  }).strict(),
}).strict();

export type UserDto = z.infer<typeof UserResponse>;
export type OrgDto = z.infer<typeof OrgResponse>;
