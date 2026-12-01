"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { formText, type FormState } from "@/lib/form-state";
import { failureState, invalidState } from "@/lib/server/action-result";
import { callApi, isUnauthenticated } from "@/lib/server/api-client";
import { clearSessionCookies, readSessionCookies, sessionEndPath } from "@/lib/server/session";
import { CreateOrganization, RetryProvisioning } from "../schemas";
import type { OrganizationDto } from "./dto";
import { getCurrentUser } from "./queries";

/**
 * Account actions. Every export is a public POST endpoint (auth-and-security.md:70-97). Each one:
 * 1. authenticates first (a session must exist here, and the API checks the access token again);
 * 2. validates with the shared schema;
 * 3. leaves authorization to the API, which checks membership and role on every call;
 * 4. returns a serializable result.
 * Ids sent by the browser are never trusted for ownership: the API decides.
 */

const SIGN_IN = "/signin?next=%2Faccount";

async function requireSession(): Promise<void> {
  if (!(await readSessionCookies()).refreshToken) redirect(SIGN_IN);
}

export type CreateOrganizationState = FormState<{ organization: { uuid: string; name: string } }>;

export async function createOrganizationAction(_previous: CreateOrganizationState, formData: FormData): Promise<CreateOrganizationState> {
  await requireSession();
  const values = { name: formText(formData, "name") ?? "" };
  const parsed = CreateOrganization.safeParse({
    name: values.name,
    time_zone: formText(formData, "time_zone") || undefined,
    idempotency_key: formText(formData, "idempotency_key"),
  });
  if (!parsed.success) return invalidState(parsed.error, values);

  let ended = false;
  try {
    const { name, time_zone, idempotency_key } = parsed.data;
    const { data } = await callApi<{ organization: OrganizationDto }>("/api/organizations/create", {
      method: "POST",
      auth: true,
      body: { name, ...(time_zone ? { time_zone } : {}) },
      idempotencyKey: idempotency_key,
    });
    // Re-render the account page: the list shows the new organization being set up, and the form
    // gets a fresh idempotency key.
    refresh();
    return { status: "success", organization: { uuid: data.organization.uuid, name: data.organization.name } };
  } catch (error) {
    if (isUnauthenticated(error)) ended = true;
    else return failureState(error, values);
  }
  if (ended) redirect(sessionEndPath("/account"));
  return { status: "error" };
}

export async function retryProvisioningAction(organizationUuid: string): Promise<FormState> {
  await requireSession();
  const parsed = RetryProvisioning.safeParse({ organization_uuid: organizationUuid });
  if (!parsed.success) return { status: "error", code: "NOT_FOUND", message: "Organization not found." };
  let ended = false;
  try {
    await callApi(`/api/organizations/retry-provisioning/${parsed.data.organization_uuid}`, { method: "POST", auth: true });
    return { status: "success" };
  } catch (error) {
    if (isUnauthenticated(error)) ended = true;
    else return failureState(error);
  }
  if (ended) redirect(sessionEndPath("/account"));
  return { status: "error" };
}

/** Sends the verification link again to the signed-in user's own address (never one from the browser). */
export async function resendAccountVerificationAction(): Promise<FormState> {
  await requireSession();
  const user = await getCurrentUser();
  try {
    await callApi("/api/auth/resend-verification", { method: "POST", body: { email: user.email } });
    return { status: "success" };
  } catch (error) {
    return failureState(error);
  }
}

const SIGN_OUT_TIMEOUT_MS = 2000;

/**
 * Sign out: end the session on the API, then always drop this browser's cookies, even if the API
 * could not be reached in time (client-contract.md:196-210).
 */
export async function signOutAction(): Promise<void> {
  const { refreshToken } = await readSessionCookies();
  if (refreshToken) {
    try {
      await callApi("/api/auth/logout", {
        method: "POST",
        body: { refresh_token: refreshToken, client: "web_bff" },
        timeoutMs: SIGN_OUT_TIMEOUT_MS,
      });
    } catch {
      // Logged by the transport. Signing out here still happens.
    }
  }
  clearSessionCookies(await cookies());
  redirect("/signin?signed_out=signed_out");
}

/**
 * Sign out of every device. If the API cannot be reached, this browser is still signed out, and the
 * sign-in page says the other devices may not be.
 */
export async function signOutEverywhereAction(): Promise<void> {
  let outcome: "everywhere" | "partial" | "signed_out" = "partial";
  try {
    await callApi("/api/auth/logout-all", { method: "POST", auth: true, timeoutMs: SIGN_OUT_TIMEOUT_MS });
    outcome = "everywhere";
  } catch (error) {
    // 401: this session had already ended elsewhere. Anything else: the API could not confirm.
    if (isUnauthenticated(error)) outcome = "signed_out";
  }
  clearSessionCookies(await cookies());
  redirect(`/signin?signed_out=${outcome}`);
}
