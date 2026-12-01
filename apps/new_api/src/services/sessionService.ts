import { Op, Transaction } from "sequelize";
import { db } from "../models";
import { SessionClient } from "../helpers/constants";
import { randomToken, sha256 } from "../helpers/crypto";
import { createUserSession, findAllUserSession, findOneUserSession, updateUserSession } from "../repositories/UserSessionRepository";
import { createRefreshToken, findOneRefreshToken, updateRefreshToken } from "../repositories/RefreshTokenRepository";
import { writePlatformAudit } from "./auditService";
import { AUTH } from "../utils/authConfig";
import { clock } from "../utils/clock";

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

const DAY = 86_400_000;

/**
 * Opens a session (one per sign-in/device) with its first refresh token. The session is the token
 * family; `client` pins the channel (web = cookie; desktop and web_bff = body) for its whole life.
 */
export const createSession = async (
  userId: string,
  client: SessionClient,
  deviceName: string | undefined,
  meta: RequestMeta,
  transaction: Transaction
) => {
  const now = clock.now();
  const absolute = new Date(now.getTime() + AUTH.refreshAbsoluteDays * DAY);
  const session = await createUserSession(
    {
      user_id: userId,
      client,
      device_name: deviceName ?? null,
      ip: meta.ip ?? null,
      user_agent: meta.userAgent?.slice(0, 300) ?? null,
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
      expires_at: new Date(Math.min(now.getTime() + AUTH.refreshSlidingDays * DAY, absolute.getTime())),
      created_at: now,
    },
    { transaction }
  );
  return { session, refreshToken };
};

/**
 * THE revocation helper: every sign-out, password change, reuse detection and account block goes
 * through here (.claude/docs/sessions-and-tokens.md:119). Revokes the matching live sessions and
 * all their refresh tokens. Returns how many sessions it ended.
 */
export const revokeSessions = async (
  scope: { userId: string; sessionId?: string; exceptSessionId?: string },
  reason: string,
  transaction: Transaction
): Promise<number> => {
  const now = clock.now();
  const where: any = { user_id: scope.userId, revoked_at: null };
  if (scope.sessionId) where.id = scope.sessionId;
  if (scope.exceptSessionId) where.id = { [Op.ne]: scope.exceptSessionId };
  const sessions = await findAllUserSession({ where, attributes: ["id"], transaction });
  if (!sessions.length) return 0;
  const ids = sessions.map((s: any) => s.get("id"));
  await updateUserSession({ revoked_at: now, revoked_reason: reason }, { where: { id: ids }, transaction });
  await updateRefreshToken({ revoked_at: now }, { where: { session_id: ids, revoked_at: null }, transaction });
  return ids.length;
};

export type RefreshOutcome =
  | { kind: "ok"; userUuid: string; sessionUuid: string; refreshToken: string }
  | { kind: "invalid" };

/**
 * Rotates a refresh token. The presented token is claimed with one conditional update
 * (used_at IS NULL), and its successor is created in the same commit. Presenting a token that was
 * already used is treated as theft and revokes the whole session, except within a 5 s grace while
 * the successor is still unused (two tabs refreshing at the same moment).
 * Invalid, expired, reused and wrong-channel tokens all get the same answer.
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
      include: [{ model: db.User, as: "user", required: true, attributes: ["id", "uuid", "is_active", "is_suspended", "deleted_at"] }],
      // Lock only the session row (Postgres cannot lock the nullable side of a join).
      lock: { level: transaction.LOCK.UPDATE, of: db.UserSession },
      transaction,
    });
    if (!session) return { kind: "invalid" } as const;
    const user = (session as any).user;

    if (claimed !== 1) {
      const usedAt = token.get("used_at") as Date | null;
      if (usedAt && !token.get("revoked_at") && !session.get("revoked_at")) {
        const successor = await findOneRefreshToken({ where: { parent_id: token.get("id") }, transaction });
        const concurrent = successor && !successor.get("used_at") && now.getTime() - usedAt.getTime() <= AUTH.refreshReuseGraceMs;
        if (!concurrent) {
          await revokeSessions({ userId: user.get("id"), sessionId: session.get("id") }, "refresh_reuse", transaction);
          await writePlatformAudit(
            { actorType: "system", actorUserUuid: user.get("uuid"), action: "session.refresh_reuse_detected", targetType: "session", targetUuid: session.get("uuid"), ip: meta.ip },
            transaction
          );
        }
      }
      return { kind: "invalid" } as const;
    }

    const live =
      !session.get("revoked_at") &&
      (session.get("absolute_expires_at") as Date) > now &&
      session.get("client") === client &&
      user?.get("is_active") === true &&
      user?.get("is_suspended") !== true &&
      !user?.get("deleted_at");
    if (!live) return { kind: "invalid" } as const;

    const next = randomToken();
    const absolute = (session.get("absolute_expires_at") as Date).getTime();
    await createRefreshToken(
      {
        session_id: session.get("id"),
        parent_id: token.get("id"),
        token_hash: sha256(next),
        expires_at: new Date(Math.min(now.getTime() + AUTH.refreshSlidingDays * DAY, absolute)),
        created_at: now,
      },
      { transaction }
    );
    await updateUserSession({ last_seen_at: now }, { where: { id: session.get("id") }, transaction });
    return { kind: "ok", userUuid: user.get("uuid"), sessionUuid: session.get("uuid"), refreshToken: next } as const;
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
  | { kind: "suspended" }
  | { kind: "deleted" };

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
  if (!session || session.get("revoked_at") || (session.get("absolute_expires_at") as Date) <= now) return { kind: "invalid" };
  const user = (session as any).user;
  if (user.get("deleted_at") || user.get("is_active") !== true) return { kind: "deleted" };
  if (user.get("is_suspended") === true) return { kind: "suspended" };
  return { kind: "ok", user, session };
};
