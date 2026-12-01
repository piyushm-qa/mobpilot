"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SubmitButton } from "@/components/ui/submit-button";
import { onSignOutElsewhere } from "@/lib/client/session-channel";
import { signOutAction, signOutEverywhereAction } from "../server/actions";

/**
 * "Sign out" and "Sign out of all devices". Plain forms posting to Server Actions, so they work
 * before hydration. Every sign-out surface runs the same actions (client-contract.md:196). Other
 * tabs are told from the sign-in page once the cookies are gone (see SignInNotice), not here:
 * announcing on submit made them navigate while this browser was still signed in.
 */
export function SignOutButtons() {
  return (
    <>
      <form action={signOutAction}>
        <SubmitButton type="default" color="default" variant="filled" block={false} pendingLabel="Signing out…">
          Sign out
        </SubmitButton>
      </form>
      <form action={signOutEverywhereAction}>
        <SubmitButton type="default" color="default" variant="filled" block={false} pendingLabel="Signing out…">
          Sign out of all devices
        </SubmitButton>
      </form>
    </>
  );
}

/** Leaves the signed-in pages when another tab signs out. */
export function SignOutListener() {
  const router = useRouter();
  useEffect(() => onSignOutElsewhere(() => router.replace("/signin?signed_out=signed_out")), [router]);
  return null;
}
