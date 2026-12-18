import { changed, type Db, sql, tx } from "../lib/db.ts";
import { randomToken, sha256 } from "../lib/crypto.ts";
import { AUTH, type SessionClient } from "../lib/constants.ts";
import type { RequestMeta } from "../lib/context.ts";
import { writeAudit } from "./audit.ts";
import { isAdmin, loadAdminPrincipal } from "./adminAccess.ts";
import { canUsePortal, loadMembership } from "./orgAccess.ts";

/** What the desktop app reports about itself at sign-in. */
export interface ClientInfo {
  platform?: string;
  version?: string;
  build?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Admin panel and organization portal sessions are short; every other kind uses the member lifetimes. */
const lifetimes = (client: SessionClient) =>
  client === "admin_web" || client === "portal_web"
    ? { slidingMs: AUTH.adminSlidingHours * HOUR, absoluteMs: AUTH.adminAbsoluteHours * HOUR }
    : { slidingMs: AUTH.refreshSlidingDays * DAY, absoluteMs: AUTH.refreshAbsoluteDays * DAY };

/**
 * Why a session was ended, as revokeSessions records it. Ends caused by the account's state are
 * told to whoever presents one of that session's tokens, so the app can say why it was signed out.
 */
export const REVOKE_REASONS = {
  accountSuspended: "account_suspended",
  accountDeleted: "account_deleted",
  desktopAccessOff: "desktop_access_off",
} as const;

export type AccountBlock = "suspended" | "deleted" | "desktop_access_required";

const blockFromReason = (reason: string | null | undefined): AccountBlock | null => {
  if (reason === REVOKE_REASONS.accountSuspended) return "suspended";
  if (reason === REVOKE_REASONS.accountDeleted) return "deleted";
  if (reason === REVOKE_REASONS.desktopAccessOff) return "desktop_access_required";
  return null;
};

interface AccountState {
  is_active: boolean;
  is_suspended: boolean;
  deleted_at: Date | null;
  desktop_access: boolean;
  /** The status of the person's organization, null when they have none. */
  org_status?: string | null;
}

/**
 * The account's own state for a session of this client, or null when it may be used. A suspended
 * organization locks its members' desktop apps with the same answer as access turned off, which
 * every released app already understands (it signs out and says to ask the admin). Admin panel
 * sessions never depend on an organization: a super admin can belong to one.
 */
const accountBlock = (user: AccountState | undefined, client: SessionClient): AccountBlock | null => {
  if (!user || user.deleted_at || user.is_active !== true) return "deleted";
  if (user.is_suspended === true) return "suspended";
  if (client === "desktop" && user.desktop_access !== true) return "desktop_access_required";
  if (client === "desktop" && user.org_status === "suspended") return "desktop_access_required";
  return null;
};

export interface SessionRow {
  id: string;
  uuid: string;
  client: SessionClient;
  absolute_expires_at: Date;
}

/**
 * Opens a session (one per sign-in/device) with its first refresh token. The session is the token
 * family; `client` pins the channel (web = cookie; desktop and web_bff = body) for its whole life.
 */
export const createSession = async (
  t: Db,
  userId: string,
  client: SessionClient,
  deviceName: string | undefined,
  meta: RequestMeta,
  clientInfo: ClientInfo = {},
): Promise<{ session: SessionRow; refreshToken: string }> => {
  const now = new Date();
  const { slidingMs, absoluteMs } = lifetimes(client);
  const absolute = new Date(now.getTime() + absoluteMs);
  const [session] = await t`
    insert into user_sessions (uuid, user_id, client, device_name, ip, user_agent, client_platform, client_version,
                               client_build, created_at, last_seen_at, absolute_expires_at)
    values (gen_random_uuid(), ${userId}, ${client}, ${deviceName ?? null}, ${meta.ip ? meta.ip.slice(0, 64) : null},
            ${meta.userAgent ? meta.userAgent.slice(0, 300) : null}, ${clientInfo.platform ?? null},
            ${clientInfo.version ?? null}, ${clientInfo.build ?? null}, ${now}, ${now}, ${absolute})
    returning id, uuid, client, absolute_expires_at`;
  const refreshToken = randomToken();
  await t`
    insert into refresh_tokens (session_id, token_hash, expires_at, created_at)
    values (${session.id}, ${sha256(refreshToken)}, ${new Date(Math.min(now.getTime() + slidingMs, absolute.getTime()))}, ${now})`;
  return { session, refreshToken };
};

/** Creates the successor of a refresh token in the same session. Returns the raw token. */
const issueSuccessor = async (t: Db, session: SessionRow, parentId: string, now: Date) => {
  const next = randomToken();
  const absolute = new Date(session.absolute_expires_at).getTime();
  await t`
    insert into refresh_tokens (session_id, parent_id, token_hash, expires_at, created_at)
    values (${session.id}, ${parentId}, ${sha256(next)},
            ${new Date(Math.min(now.getTime() + lifetimes(session.client).slidingMs, absolute))}, ${now})`;
  await t`update user_sessions set last_seen_at = ${now} where id = ${session.id}`;
  return next;
};

/**
 * THE revocation helper: every sign-out, password change, reuse detection and account block goes
 * through here. Revokes the matching live sessions and all their refresh tokens. Returns how many
 * sessions it ended.
 */
export const revokeSessions = async (
  t: Db,
  scope: { userId: string; sessionId?: string; exceptSessionId?: string; client?: SessionClient },
  reason: string,
): Promise<number> => {
  const now = new Date();
  const ended = await t`
    update user_sessions set revoked_at = ${now}, revoked_reason = ${reason}
     where user_id = ${scope.userId} and revoked_at is null
       ${scope.sessionId ? t`and id = ${scope.sessionId}` : t``}
       ${scope.exceptSessionId ? t`and id <> ${scope.exceptSessionId}` : t``}
       ${scope.client ? t`and client = ${scope.client}` : t``}
    returning id`;
  if (!ended.length) return 0;
  const ids = ended.map((s: { id: string }) => s.id);
  await t`update refresh_tokens set revoked_at = ${now} where session_id in ${t(ids)} and revoked_at is null`;
  return ids.length;
};

export type RefreshOutcome =
  | { kind: "ok"; userId: string; userUuid: string; sessionUuid: string; refreshToken: string; mustChangePassword: boolean }
  | { kind: "invalid" }
  | { kind: AccountBlock };

/**
 * Rotates a refresh token. The presented token is claimed with one conditional update
 * (used_at IS NULL), and its successor is created in the same commit. Presenting a token that was
 * already used is treated as theft and revokes the whole session, except:
 * - within a 5 s grace while the successor is still unused (two tabs refreshing at the same moment);
 * - for the desktop app, within 60 s while the successor is still unused: the app lost the answer
 *   (Wi-Fi drop, sleep), so it gets a new pair and the lost successor stops working.
 * Invalid, expired, reused and wrong-channel tokens all get the same answer. A session ended
 * because of the account's state (suspended, deleted, desktop access off) says so instead.
 */
export const rotateRefreshToken = (presented: string, client: SessionClient, meta: RequestMeta): Promise<RefreshOutcome> => {
  const hash = sha256(presented);
  return tx(async (t): Promise<RefreshOutcome> => {
    const now = new Date();
    const claimed = changed(
      await t`update refresh_tokens set used_at = ${now}
               where token_hash = ${hash} and used_at is null and revoked_at is null and expires_at > ${now}`,
    );
    const [token] = await t`select id, session_id, used_at, revoked_at from refresh_tokens where token_hash = ${hash}`;
    if (!token) return { kind: "invalid" };
    // Lock only the session row (Postgres cannot lock the nullable side of a join).
    const [row] = await t`
      select s.id, s.uuid, s.client, s.revoked_at, s.revoked_reason, s.absolute_expires_at,
             u.id as user_id, u.uuid as user_uuid, u.is_active, u.is_suspended, u.deleted_at, u.desktop_access,
             u.temp_password_expires_at,
             (select o.status from organization_members m
                join organizations o on o.id = m.organization_id and o.deleted_at is null
               where m.user_id = u.id and m.removed_at is null limit 1) as org_status
        from user_sessions s join users u on u.id = s.user_id
       where s.id = ${token.session_id}
         for update of s`;
    if (!row || row.client !== client) return { kind: "invalid" };
    const session: SessionRow = { id: row.id, uuid: row.uuid, client: row.client, absolute_expires_at: row.absolute_expires_at };

    if (row.revoked_at) {
      const block = blockFromReason(row.revoked_reason);
      return block ? { kind: block } : { kind: "invalid" };
    }

    const ok = async (next: string): Promise<RefreshOutcome> => {
      if (client === "admin_web" && !isAdmin(await loadAdminPrincipal(row.user_id, t))) {
        await revokeSessions(t, { userId: row.user_id, sessionId: row.id }, "admin_role_removed");
        return { kind: "invalid" };
      }
      // The portal is for owners and admins of an organization that is not suspended.
      if (client === "portal_web" && !canUsePortal(await loadMembership(row.user_id, t))) {
        await revokeSessions(t, { userId: row.user_id, sessionId: row.id }, "portal_access_removed");
        return { kind: "invalid" };
      }
      return {
        kind: "ok",
        userId: row.user_id,
        userUuid: row.user_uuid,
        sessionUuid: row.uuid,
        refreshToken: next,
        mustChangePassword: Boolean(row.temp_password_expires_at),
      };
    };

    if (claimed !== 1) {
      const usedAt = token.used_at as Date | null;
      if (!usedAt || token.revoked_at) return { kind: "invalid" };
      const [successor] = await t`
        select id, used_at from refresh_tokens
         where parent_id = ${token.id} and revoked_at is null
         order by created_at desc limit 1`;
      const pending = Boolean(successor && !successor.used_at);
      const age = now.getTime() - new Date(usedAt).getTime();
      if (pending && client === "desktop" && age <= AUTH.refreshLostAnswerGraceMs) {
        const block = accountBlock(row, client);
        if (block) return { kind: block };
        if (new Date(row.absolute_expires_at) <= now) return { kind: "invalid" };
        await t`update refresh_tokens set revoked_at = ${now} where id = ${successor.id}`;
        return ok(await issueSuccessor(t, session, token.id, now));
      }
      if (!(pending && age <= AUTH.refreshReuseGraceMs)) {
        await revokeSessions(t, { userId: row.user_id, sessionId: row.id }, "refresh_reuse");
        await writeAudit(
          {
            actorType: "system",
            actorUserUuid: row.user_uuid,
            action: "session.refresh_reuse_detected",
            targetType: "session",
            targetUuid: row.uuid,
            ip: meta.ip,
          },
          t,
        );
      }
      return { kind: "invalid" };
    }

    if (new Date(row.absolute_expires_at) <= now) return { kind: "invalid" };
    const block = accountBlock(row, client);
    if (block) return { kind: block };
    return ok(await issueSuccessor(t, session, token.id, now));
  });
};

/** The live session behind a refresh token, or null (logout ignores unknown tokens). */
export const findSessionByRefreshToken = async (t: Db, presented: string) => {
  const [token] = await t`select session_id from refresh_tokens where token_hash = ${sha256(presented)}`;
  if (!token) return null;
  const [session] = await t`select id, uuid, user_id from user_sessions where id = ${token.session_id} and revoked_at is null`;
  return (session as { id: string; uuid: string; user_id: string } | undefined) ?? null;
};

export interface SessionUser {
  id: string;
  uuid: string;
  email: string;
  first_name: string;
  last_name: string | null;
  email_verified_at: Date | null;
  is_active: boolean;
  is_verified: boolean;
  is_suspended: boolean;
  deleted_at: Date | null;
  desktop_access: boolean;
  temp_password_expires_at: Date | null;
}

export type AuthenticateResult =
  | { kind: "ok"; user: SessionUser; session: { id: string; uuid: string; client: SessionClient } }
  | { kind: "invalid" }
  | { kind: AccountBlock };

/**
 * Resolves an access token to a live session and account, on every request: sign-out, password
 * reset and account blocks take effect at once, not when the token expires. Fails closed.
 */
export const authenticateSession = async (claims: { userUuid: string; sessionUuid: string }): Promise<AuthenticateResult> => {
  const [row] = await sql`
    select s.id as session_id, s.uuid as session_uuid, s.client, s.revoked_at, s.revoked_reason, s.absolute_expires_at,
           u.id, u.uuid, u.email, u.first_name, u.last_name, u.email_verified_at, u.is_active, u.is_verified,
           u.is_suspended, u.deleted_at, u.desktop_access, u.temp_password_expires_at,
           (select o.status from organization_members m
              join organizations o on o.id = m.organization_id and o.deleted_at is null
             where m.user_id = u.id and m.removed_at is null limit 1) as org_status
      from user_sessions s
      join users u on u.id = s.user_id and u.uuid = ${claims.userUuid}
     where s.uuid = ${claims.sessionUuid}`;
  const now = new Date();
  if (!row) return { kind: "invalid" };
  if (row.revoked_at) {
    const block = blockFromReason(row.revoked_reason);
    return block ? { kind: block } : { kind: "invalid" };
  }
  if (new Date(row.absolute_expires_at) <= now) return { kind: "invalid" };
  const block = accountBlock(row, row.client);
  if (block) return { kind: block };
  return { kind: "ok", user: row, session: { id: row.session_id, uuid: row.session_uuid, client: row.client } };
};
