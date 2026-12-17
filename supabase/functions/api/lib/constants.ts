/**
 * Allowed values of CHECK-constrained columns and the sign-in settings. The lists match the CHECK
 * constraints in supabase/migrations, so the API's allow-lists and the database cannot drift.
 */

/**
 * How a session holds its refresh token, pinned for the session's whole life:
 * web = httpOnly cookie in the browser; desktop = request body (the desktop app's keychain);
 * web_bff = request body, held by a website's own server for the browser;
 * admin_web = the admin panel's own httpOnly cookie (mp_admin_rt), admins only.
 */
export const SESSION_CLIENTS = ["web", "desktop", "web_bff", "admin_web"] as const;
export type SessionClient = (typeof SESSION_CLIENTS)[number];
/** Clients that receive and present the refresh token in the body instead of a cookie. */
export const BODY_CHANNEL_CLIENTS = ["desktop", "web_bff"] as const;

export const EMAIL_TOKEN_PURPOSES = ["verify_email", "password_reset"] as const;
export type EmailTokenPurpose = (typeof EMAIL_TOKEN_PURPOSES)[number];

/** Platforms the desktop app reports at sign-in and in the update check. */
export const CLIENT_PLATFORMS = ["win32", "linux", "darwin"] as const;

export type AuditActorType = "user" | "agent" | "system" | "super_admin" | "anonymous";

/** Desktop releases (app_releases). */
export const RELEASE_PLATFORMS = ["win32", "linux"] as const;
export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];
export const RELEASE_ARCHES = ["x64", "arm64"] as const;
/** Installer kind per platform: the Windows NSIS setup, the Ubuntu .deb. */
export const RELEASE_KINDS: Record<ReleasePlatform, string> = { win32: "nsis", linux: "deb" };
export const RELEASE_UPDATE_TYPES = ["optional", "required"] as const;
export type ReleaseUpdateType = (typeof RELEASE_UPDATE_TYPES)[number];

/** One constant per lifetime feeds both the token and the stored expiry. */
export const AUTH = {
  /** Access token lifetime: 15 minutes. */
  accessTokenTtlSec: 15 * 60,
  /** Refresh token: sliding 30 days, at most 90 days after sign-in. */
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
  /** Admin panel sessions: 8 hours from last use, 24 hours at most. */
  adminSlidingHours: 8,
  adminAbsoluteHours: 24,
  /** A temporary password from an invite or "send new password" stops working after this. */
  tempPasswordTtlDays: 7,
  tempPasswordLength: 14,
  /** The desktop app keeps working this long after its last good answer from the server. */
  offlineGraceDays: 7,
  permitTtlDays: 7,
  /** Failures per account and client address before that address is paused. */
  lockoutThreshold: 10,
  /** Failures across all addresses for one account before every sign-in is paused. */
  lockoutAccountThreshold: 50,
  lockoutWindowMin: 15,
  lockoutDurationMin: 15,
  /** Email link lifetimes. */
  verifyTokenTtlHours: 24,
  resetTokenTtlMin: 60,
  resendCooldownSec: 60,
  signupNoticeCooldownMin: 15,
  termsVersion: "2026-11-draft",
} as const;

export const TOKEN_ISSUER = "mobpilot-api";
export const MEMBER_TOKEN_AUDIENCE = "mobpilot-member";
/** Admin panel access tokens: a member token never works on admin routes, nor the other way round. */
export const ADMIN_TOKEN_AUDIENCE = "mobpilot-admin";

/** Web clients get the refresh token in this httpOnly cookie, sent only to /api/auth. */
export const REFRESH_COOKIE = "mp_rt";
export const REFRESH_COOKIE_PATH = "/api/auth";
/** The admin panel's refresh cookie: httpOnly, Secure, SameSite=Strict, same path. */
export const ADMIN_REFRESH_COOKIE = "mp_admin_rt";

/** The admin's emailed sign-in code: 10 minutes, 5 tries, a new code at most once a minute, 3 times. */
export const SIGNIN_CODE = { ttlMin: 10, maxAttempts: 5, maxSends: 4, resendCooldownSec: 60 } as const;
