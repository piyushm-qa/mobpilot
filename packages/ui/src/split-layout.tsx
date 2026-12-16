import type { ReactNode } from 'react';
import { BrandWaves, LogoLockup } from './brand/Logo';

/**
 * Sign-in and public pages (the admin panel, the app's sign-in): the details panel on the left (dark, logo,
 * headline, lead, waves) and the form on the right (plain white). Edge to edge; on a phone the panel sits on top.
 */
export function SplitLayout({ headline, lead, children }: { headline: string; lead: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface-1 lg:flex-row">
      <section className="relative isolate flex shrink-0 flex-col overflow-hidden bg-brand-ink px-6 pt-8 pb-10 text-white sm:px-10 lg:w-[46%] lg:px-14 lg:pt-12 lg:pb-14">
        <LogoLockup inverse height={30} />
        <div className="mt-10 max-w-xl lg:mt-auto lg:mb-60">
          <h1 className="text-h3 font-bold tracking-[-0.02em] break-words sm:text-h2">{headline}</h1>
          <div className="mt-3 text-body text-white/75">{lead}</div>
        </div>
        <BrandWaves tone="dark" className="absolute inset-x-0 bottom-0 -z-10 h-40 w-full opacity-90 lg:h-56" />
      </section>
      <main className="flex flex-1 items-start justify-center px-6 py-10 sm:px-10 lg:items-center lg:px-16">
        <div className="w-full max-w-[440px]">{children}</div>
      </main>
    </div>
  );
}
