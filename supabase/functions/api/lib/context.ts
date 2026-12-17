import type { Context } from "hono";
import type { SessionClient } from "./constants.ts";

/** The signed-in person, set by the member and admin checks (middleware/auth.ts). */
export interface RequestUser {
  id: string;
  uuid: string;
  email: string;
  first_name: string;
  last_name: string | null;
  email_verified: boolean;
  must_change_password: boolean;
  session_id: string;
  session_uuid: string;
  session_client: SessionClient;
  roles: string[];
  permissions?: Set<string>;
  is_super_admin?: boolean;
}

export type AppEnv = {
  Variables: {
    requestId: string;
    /** The client's address (lib/ip.ts). */
    ip: string;
    /** The parsed request body ({} when there is none). */
    // deno-lint-ignore no-explicit-any
    body: any;
    /** Validated parts of the request (middleware/request.ts: valid). */
    // deno-lint-ignore no-explicit-any
    valid: Record<string, any>;
    user: RequestUser | undefined;
  };
};

export type AppContext = Context<AppEnv>;

/** Who made the request, for sessions and the audit log. */
export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export const metaOf = (c: AppContext): RequestMeta => ({
  ip: c.get("ip"),
  userAgent: c.req.header("user-agent") ?? undefined,
});

export const userOf = (c: AppContext): RequestUser => {
  const user = c.get("user");
  if (!user) throw new Error("no signed-in user on this route");
  return user;
};
