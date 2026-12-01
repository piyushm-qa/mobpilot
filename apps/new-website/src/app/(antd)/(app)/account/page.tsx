import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountSections, AccountSkeleton } from "@/features/account/components/account-sections";

export const metadata: Metadata = {
  title: "Your account",
  description: "Your MobPilot account and organizations.",
  robots: { index: false, follow: false },
};

/**
 * The account page. Its data is per user and read on every request; it streams in behind
 * <Suspense> while the layout's chrome shows at once.
 */
export default function AccountPage() {
  return (
    <Suspense fallback={<AccountSkeleton />}>
      <AccountSections />
    </Suspense>
  );
}
