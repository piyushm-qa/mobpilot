"use client";

import "@/styles/globals.css";

/**
 * Last-resort error page, when the root layout itself fails. It replaces the root layout, so it
 * renders <html> and <body>. It never shows the error's message (routing-and-layouts.md:176-178).
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="grid min-h-screen place-items-center bg-page p-6 font-sans text-ink">
        <main className="grid max-w-md gap-4 text-center">
          <h1 className="text-3xl font-bold tracking-tight">Something went wrong</h1>
          <p className="text-muted">The page could not be shown. Try again in a moment.</p>
          <p>
            <button type="button" className="rounded-xl bg-accent px-5 py-3 font-semibold text-white hover:bg-accent-dark" onClick={reset}>
              Try again
            </button>
          </p>
        </main>
      </body>
    </html>
  );
}
