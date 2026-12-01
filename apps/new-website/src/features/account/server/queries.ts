import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { callApi } from "@/lib/server/api-client";
import { ApiError } from "@/lib/server/backend";
import { sessionEndPath } from "@/lib/server/session";
import type { AccountUser, OrganizationSummary } from "../types";
import { toAccountUser, toOrganizationSummary, type OrganizationDto, type UserDto } from "./dto";

/**
 * Account reads (the data access layer).
 *
 * Every read is per user, so none of them is ever stored in a shared cache (rendering-and-caching.md:364-366).
 * `React.cache` dedupes them within one request only. This is how the account layout and page
 * share one fetch: the layout's user menu and the page both call `getCurrentUser()`, and the API
 * is asked once per request.
 */

/** Codes that mean "this session can no longer act": confirm with /api/session/end, then sign in. */
const SESSION_OVER = new Set(["UNAUTHENTICATED", "ACCOUNT_SUSPENDED", "ACCOUNT_DELETED"]);

async function withSession<T>(read: () => Promise<T>, next = "/account"): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof ApiError && SESSION_OVER.has(error.code))) throw error;
  }
  // Outside the try: redirect() works by throwing (data-fetching-and-mutations.md:186-189).
  redirect(sessionEndPath(next));
}

export const getCurrentUser = cache(
  (): Promise<AccountUser> => withSession(async () => toAccountUser((await callApi<UserDto>("/api/user/self", { auth: true })).data))
);

export const listOrganizations = cache(
  (): Promise<OrganizationSummary[]> =>
    withSession(async () => {
      const { data } = await callApi<{ organizations: OrganizationDto[] }>("/api/organizations/all", { auth: true });
      return data.organizations.map(toOrganizationSummary);
    })
);

/** For the provisioning poll (Route Handler): throws ApiError instead of redirecting. */
export async function getOrganization(organizationUuid: string): Promise<OrganizationSummary> {
  const { data } = await callApi<{ organization: OrganizationDto }>(`/api/organizations/get/${encodeURIComponent(organizationUuid)}`, {
    auth: true,
  });
  return toOrganizationSummary(data.organization);
}
