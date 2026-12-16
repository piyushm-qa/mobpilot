/**
 * Member (MobPilot account) authentication settings, ported from apps/cloud-api/src/config.ts.
 * One constant per lifetime feeds both the JWT `exp` and the stored expiry
 * (.claude/docs/sessions-and-tokens.md:62).
 */
export const AUTH = {
  /** Access token lifetime (security.md: 15 minutes). */
  accessTokenTtlSec: 15 * 60,
  /** Refresh token: sliding 30 days, hard cap 90 days after sign-in (decision D12). */
  refreshSlidingDays: 30,
  refreshAbsoluteDays: 90,
  /** Two tabs refreshing at once: reuse of a just-rotated token within this window is not theft. */
  refreshReuseGraceMs: 5_000,
  /**
   * The desktop app lost the answer to a refresh (Wi-Fi drop, sleep): the same token sent again
   * within this window, while its successor is still unused, gets a new pair instead of ending
   * the session. Desktop sessions only.
   */
  refreshLostAnswerGraceMs: 60_000,
  /** Admin panel sessions (client admin_web): 8 hours from last use, 24 hours at most. */
  adminSlidingHours: 8,
  adminAbsoluteHours: 24,
  /** A temporary password from an invite or "send new password" stops working after this. */
  tempPasswordTtlDays: 7,
  /** Length of a generated temporary password. */
  tempPasswordLength: 14,
  /** The desktop app keeps working this long after its last good answer from the server. */
  offlineGraceDays: 7,
  /** Lifetime of the signed permit the desktop app keeps (renewed at every refresh). */
  permitTtlDays: 7,
  /** BR-03: failures per account and client IP before that IP is paused. */
  lockoutThreshold: 10,
  /** Failures across all IPs for one account before every sign-in is paused. */
  lockoutAccountThreshold: 50,
  lockoutWindowMin: 15,
  lockoutDurationMin: 15,
  /** BR-04: email link lifetimes. */
  verifyTokenTtlHours: 24,
  resetTokenTtlMin: 60,
  resendCooldownSec: 60,
  signupNoticeCooldownMin: 15,
  /** BR-09 and BR-10. */
  orgsPerUserPerDay: 3,
  trialDays: 14,
  termsVersion: "2026-11-draft",
  /**
   * bcrypt cost (.claude/docs/security.md:107: 12, never lower). The automated test suite alone
   * uses 4 so lockout tests can make dozens of password checks; the value is fixed per process.
   */
  bcryptCost: process.env.NODE_ENV === "test" ? 4 : 12,
} as const;

export const MEMBER_TOKEN_ISSUER = "mobpilot-api";
export const MEMBER_TOKEN_AUDIENCE = "mobpilot-member";
/** Admin panel access tokens: a member token never works on admin routes, nor the other way round. */
export const ADMIN_TOKEN_AUDIENCE = "mobpilot-admin";

/** Web clients get the refresh token in this httpOnly cookie, sent only to /api/auth. */
export const REFRESH_COOKIE = "mp_rt";
export const REFRESH_COOKIE_PATH = "/api/auth";
/** The admin panel's refresh cookie: httpOnly, Secure, SameSite=Strict, same path. */
export const ADMIN_REFRESH_COOKIE = "mp_admin_rt";
