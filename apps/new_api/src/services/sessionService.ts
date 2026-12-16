import { Op, Transaction } from "sequelize";
import { db } from "../models";
import { SessionClient } from "../helpers/constants";
import { randomToken, sha256 } from "../helpers/crypto";
import { createUserSession, findAllUserSession, findOneUserSession, updateUserSession } from "../repositories/UserSessionRepository";
import { createRefreshToken, findOneRefreshToken, updateRefreshToken } from "../repositories/RefreshTokenRepository";
import { writePlatformAudit } from "./auditService";
import { isAdmin, loadAdminPrincipal } from "./adminAccessService";
import { AUTH } from "../utils/authConfig";
import { clock } from "../utils/clock";

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

/** What the desktop app reports about itself at sign-in. */
export interface ClientInfo {
  platform?: string;
  version?: string;
  build?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Admin panel sessions are short; every other kind uses the member lifetimes. */
const lifetimes = (client: SessionClient) =>
  client === "admin_web"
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

/** The account's own state for a session of this client, or null when it may be used. */
const accountBlock = (user: any, client: SessionClient): AccountBlock | null => {
  if (!user || user.get("deleted_at") || user.get("is_active") !== true) return "deleted";
  if (user.get("is_suspended") === true) return "suspended";
  if (client === "desktop" && user.get("desktop_access") !== true) return "desktop_access_required";
  return null;
};

const SESSION_USER_ATTRIBUTES = ["id", "uuid", "is_active", "is_suspended", "deleted_at", "desktop_access", "temp_password_expires_at"];

/**
 * Opens a session (one per sign-in/device) with its first refresh token. The session is the token
 * family; `client` pins the channel (web = cookie; desktop and web_bff = body) for its whole life.
 */
export const createSession = async (
  userId: string,
  client: SessionClient,
  deviceName: string | undefined,
  meta: RequestMeta,
  transaction: Transaction,
  clientInfo: ClientInfo = {}
) => {
  const now = clock.now();
  const { slidingMs, absoluteMs } = lifetimes(client);
  const absolute = new Date(now.getTime() + absoluteMs);
  const session = await createUserSession(
    {
      user_id: userId,
      client,
      device_name: deviceName ?? null,
      ip: meta.ip ?? null,
      user_agent: meta.userAgent?.slice(0, 300) ?? null,
      client_platform: clientInfo.platform ?? null,
      client_version: clientInfo.version ?? null,
      client_build: clientInfo.build ?? null,
      created_at: now,
      last_seen_at: now,
      absolute_expires_at: absolute,
    },
    { transaction }
  );
  const refreshToken = randomToken();
  await createRefreshToken(
    {
      session_id: session.get("id"),
      token_hash: sha256(refreshToken),
      expires_at: new Date(Math.min(now.getTime() + slidingMs, absolute.getTime())),
      created_at: now,
    },
    { transaction }
  );
  return { session, refreshToken };
};

/** Creates the successor of a refresh token in the same session. Returns the raw token. */
const issueSuccessor = async (session: any, parentId: string, now: Date, transaction: Transaction) => {
  const next = randomToken();
  const absolute = (session.get("absolute_expires_at") as Date).getTime();
  await createRefreshToken(
    {
      session_id: session.get("id"),
      parent_id: parentId,
      token_hash: sha256(next),
      expires_at: new Date(Math.min(now.getTime() + lifetimes(session.get("client")).slidingMs, absolute)),
      created_at: now,
    },
    { transaction }
  );
  await updateUserSession({ last_seen_at: now }, { where: { id: session.get("id") }, transaction });
  return next;
};

/**
 * THE revocation helper: every sign-out, password change, reuse detection and account block goes
 * through here (.claude/docs/sessions-and-tokens.md:119). Revokes the matching live sessions and
 * all their refresh tokens. Returns how many sessions it ended.
 */
export const revokeSessions = async (
  scope: { userId: string; sessionId?: string; exceptSessionId?: string; client?: SessionClient },
  reason: string,
  transaction: Transaction
): Promise<number> => {
  const now = clock.now();
  const where: any = { user_id: scope.userId, revoked_at: null };
  if (scope.sessionId) where.id = scope.sessionId;
  if (scope.exceptSessionId) where.id = { [Op.ne]: scope.exceptSessionId };
  if (scope.client) where.client = scope.client;
  const sessions = await findAllUserSession({ where, attributes: ["id"], transaction });
  if (!sessions.length) return 0;
  const ids = sessions.map((s: any) => s.get("id"));
  await updateUserSession({ revoked_at: now, revoked_reason: reason }, { where: { id: ids }, transaction });
  await updateRefreshToken({ revoked_at: now }, { where: { session_id: ids, revoked_at: null }, transaction });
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
export const rotateRefreshToken = async (presented: string, client: SessionClient, meta: RequestMeta): Promise<RefreshOutcome> => {
  const hash = sha256(presented);
  return db.sequelize.transaction(async (transaction: Transaction) => {
    const now = clock.now();
    const [claimed] = await updateRefreshToken(
      { used_at: now },
      { where: { token_hash: hash, used_at: null, revoked_at: null, expires_at: { [Op.gt]: now } }, transaction }
    );
    const token = await findOneRefreshToken({ where: { token_hash: hash }, transaction });
    if (!token) return { kind: "invalid" } as const;
    const session = await findOneUserSession({
      where: { id: token.get("session_id") },
      include: [{ model: db.User, as: "user", required: true, attributes: SESSION_USER_ATTRIBUTES }],
      // Lock only the session row (Postgres cannot lock the nullable side of a join).
      lock: { level: transaction.LOCK.UPDATE, of: db.UserSession },
      transaction,
    });
    if (!session || session.get("client") !== client) return { kind: "invalid" } as const;
    const user = (session as any).user;

    if (session.get("revoked_at")) {
      const block = blockFromReason(session.get("revoked_reason") as string | null);
      return block ? ({ kind: block } as const) : ({ kind: "invalid" } as const);
    }

    const ok = async (next: string) => {
      if (client === "admin_web" && !isAdmin(await loadAdminPrincipal(user.get("id"), transaction))) {
        await revokeSessions({ userId: user.get("id"), sessionId: session.get("id") }, "admin_role_removed", transaction);
        return { kind: "invalid" } as const;
      }
      return {
        kind: "ok",
        userId: user.get("id"),
        userUuid: user.get("uuid"),
        sessionUuid: session.get("uuid"),
        refreshToken: next,
        mustChangePassword: Boolean(user.get("temp_password_expires_at")),
      } as const;
    };

    if (claimed !== 1) {
      const usedAt = token.get("used_at") as Date | null;
      if (!usedAt || token.get("revoked_at")) return { kind: "invalid" } as const;
      const successor = await findOneRefreshToken({
        where: { parent_id: token.get("id"), revoked_at: null },
        order: [["created_at", "DESC"]],
        transaction,
      });
      const pending = Boolean(successor && !successor.get("used_at"));
      const age = now.getTime() - usedAt.getTime();
      if (pending && client === "desktop" && age <= AUTH.refreshLostAnswerGraceMs) {
        const block = accountBlock(user, client);
        if (block) return { kind: block } as const;
        if ((session.get("absolute_expires_at") as Date) <= now) return { kind: "invalid" } as const;
        await updateRefreshToken({ revoked_at: now }, { where: { id: successor!.get("id") }, transaction });
        return ok(await issueSuccessor(session, token.get("id") as string, now, transaction));
      }
      if (!(pending && age <= AUTH.refreshReuseGraceMs)) {
        await revokeSessions({ userId: user.get("id"), sessionId: session.get("id") }, "refresh_reuse", transaction);
        await writePlatformAudit(
          { actorType: "system", actorUserUuid: user.get("uuid"), action: "session.refresh_reuse_detected", targetType: "session", targetUuid: session.get("uuid"), ip: meta.ip },
          transaction
        );
      }
      return { kind: "invalid" } as const;
    }

    if ((session.get("absolute_expires_at") as Date) <= now) return { kind: "invalid" } as const;
    const block = accountBlock(user, client);
    if (block) return { kind: block } as const;
    return ok(await issueSuccessor(session, token.get("id") as string, now, transaction));
  });
};

/** The live session behind a refresh token, or null (logout ignores unknown tokens). */
export const findSessionByRefreshToken = async (presented: string, transaction: Transaction) => {
  const token = await findOneRefreshToken({ where: { token_hash: sha256(presented) }, attributes: ["session_id"], transaction });
  if (!token) return null;
  return findOneUserSession({ where: { id: token.get("session_id"), revoked_at: null }, transaction });
};

export type AuthenticateResult =
  | { kind: "ok"; user: any; session: any }
  | { kind: "invalid" }
  | { kind: AccountBlock };

/**
 * Resolves an access token to a live session and account, on every request: sign-out, password
 * reset and account blocks take effect at once, not when the JWT expires. A stateful check fails
 * closed (.claude/docs/sessions-and-tokens.md:72-85).
 */
export const authenticateSession = async (claims: { userUuid: string; sessionUuid: string }): Promise<AuthenticateResult> => {
  const session = await findOneUserSession({
    where: { uuid: claims.sessionUuid },
    include: [{ model: db.User, as: "user", required: true, where: { uuid: claims.userUuid } }],
  });
  const now = clock.now();
  if (!session) return { kind: "invalid" };
  if (session.get("revoked_at")) {
    const block = blockFromReason(session.get("revoked_reason") as string | null);
    return block ? { kind: block } : { kind: "invalid" };
  }
  if ((session.get("absolute_expires_at") as Date) <= now) return { kind: "invalid" };
  const user = (session as any).user;
  const block = accountBlock(user, session.get("client") as SessionClient);
  if (block) return { kind: block };
  return { kind: "ok", user, session };
};
