"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { formText, type FormState } from "@/lib/form-state";
import { failureState, invalidState } from "@/lib/server/action-result";
import { callApi } from "@/lib/server/api-client";
import { safeNext } from "@/lib/server/safe-next";
import { clearSessionCookies, writeSessionCookies, type SessionTokens } from "@/lib/server/session";
import { EmailOnly, ResetPassword, SignIn, SignUp, VerifyEmail } from "../schemas";

/**
 * Sign-up, sign-in, email verification and password reset.
 *
 * Every export here is a public POST endpoint (server-client-boundary.md:258-259). Next.js checks
 * that each call comes from this site's origin. Each action validates with the same zod schema the
 * form uses, then calls the API, which applies its own rules, rate limits and no-enumeration
 * answers. Expected failures come back as FormState, never as exceptions. These calls present
 * credentials, so a 401 is a wrong password or a bad link, never "session ended"
 * (client-contract.md:110-113).
 */

type SessionData = { access_token: string; expires_in: number; refresh_token: string };

export async function signUpAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = {
    first_name: formText(formData, "first_name") ?? "",
    last_name: formText(formData, "last_name") ?? "",
    email: formText(formData, "email") ?? "",
  };
  const parsed = SignUp.safeParse({
    ...values,
    password: formText(formData, "password"),
    confirm: formText(formData, "confirm"),
    accept_terms: formText(formData, "accept_terms"),
  });
  if (!parsed.success) return invalidState(parsed.error, values);

  const { first_name, last_name, email, password } = parsed.data;
  try {
    await callApi("/api/auth/signup", {
      method: "POST",
      body: { first_name, ...(last_name ? { last_name } : {}), email, password, accept_terms: true },
    });
  } catch (error) {
    return failureState(error, values);
  }
  // The API answers the same for new and existing emails (no account enumeration), and so do we.
  return { status: "success", values: { email } };
}

export async function resendVerificationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: formText(formData, "email") ?? "" };
  const parsed = EmailOnly.safeParse(values);
  if (!parsed.success) return invalidState(parsed.error, values);
  try {
    await callApi("/api/auth/resend-verification", { method: "POST", body: parsed.data });
  } catch (error) {
    return failureState(error, values);
  }
  return { status: "success", values: { email: parsed.data.email } };
}

export async function signInAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: formText(formData, "email") ?? "" };
  const next = safeNext(formText(formData, "next"));
  const parsed = SignIn.safeParse({ email: values.email, password: formText(formData, "password") });
  if (!parsed.success) return invalidState(parsed.error, values);

  let tokens: SessionTokens;
  try {
    const { data } = await callApi<SessionData>("/api/auth/signin", {
      method: "POST",
      body: { email: parsed.data.email, password: parsed.data.password, client: "web_bff" },
    });
    tokens = { accessToken: data.access_token, accessExpiresInSec: data.expires_in, refreshToken: data.refresh_token };
  } catch (error) {
    return failureState(error, values);
  }
  writeSessionCookies(await cookies(), tokens);
  // Outside the try: redirect() works by throwing (data-fetching-and-mutations.md:186-189).
  redirect(next);
}

export async function verifyEmailAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = VerifyEmail.safeParse({ token: formText(formData, "token") });
  if (!parsed.success) {
    return { status: "error", code: "LINK_INVALID", message: "This link is invalid or has expired. Ask for a new one below." };
  }
  try {
    await callApi("/api/auth/verify-email", { method: "POST", body: parsed.data });
  } catch (error) {
    return failureState(error);
  }
  // Verifying ends every session of the account on the API, so drop this browser's copy too.
  clearSessionCookies(await cookies());
  return { status: "success" };
}

export async function forgotPasswordAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: formText(formData, "email") ?? "" };
  const parsed = EmailOnly.safeParse(values);
  if (!parsed.success) return invalidState(parsed.error, values);
  try {
    await callApi("/api/auth/forgot-password", { method: "POST", body: parsed.data });
  } catch (error) {
    return failureState(error, values);
  }
  return { status: "success", values: { email: parsed.data.email } };
}

export async function resetPasswordAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = ResetPassword.safeParse({
    token: formText(formData, "token"),
    password: formText(formData, "password"),
    confirm: formText(formData, "confirm"),
  });
  if (!parsed.success) {
    const state = invalidState(parsed.error);
    if (state.fieldErrors?.token) return { status: "error", code: "LINK_INVALID", message: "This link is invalid or has expired. Ask for a new one." };
    return state;
  }
  try {
    await callApi("/api/auth/reset-password", { method: "POST", body: { token: parsed.data.token, password: parsed.data.password } });
  } catch (error) {
    return failureState(error);
  }
  // A new password signs the account out everywhere, this browser included.
  clearSessionCookies(await cookies());
  redirect("/signin?reset=1");
}
