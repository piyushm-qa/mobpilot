import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/icons";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-page p-6 text-ink">
      <div className="grid max-w-md gap-4 text-center">
        <Logo className="mx-auto size-12" gradientId="mp-logo-404" />
        <h1 className="font-heading text-3xl font-bold tracking-tight">Page not found</h1>
        <p className="text-muted">The page you are looking for does not exist or has moved.</p>
        <p>
          <Link className="font-semibold text-accent-dark underline underline-offset-4" href="/">
            Go to the MobPilot home page
          </Link>
        </p>
      </div>
    </main>
  );
}
