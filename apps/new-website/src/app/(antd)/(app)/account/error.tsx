"use client";

import { Button } from "antd";
import { useRouter } from "next/navigation";
import { startTransition } from "react";

/**
 * The account page could not load (the API is unreachable, for example). Never shows the error's
 * message (routing-and-layouts.md:176-178).
 */
export default function AccountError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  return (
    <div className="mt-8 grid max-w-xl gap-4" role="alert">
      <h1 className="font-heading text-3xl font-bold tracking-tight">We couldn&apos;t load your account</h1>
      <p className="text-muted">MobPilot did not answer in time. Check your connection, then try again.</p>
      <div>
        <Button
          type="primary"
          onClick={() =>
            startTransition(() => {
              router.refresh();
              reset();
            })
          }
        >
          Try again
        </Button>
      </div>
    </div>
  );
}
