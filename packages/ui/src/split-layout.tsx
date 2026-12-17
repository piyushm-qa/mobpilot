import type { ReactNode } from 'react';
import { LogoLockup } from './brand/Logo';
import wavesBand from './brand/mobpilot-waves-band-dark.svg';

/** The details panel's Night gradient: a violet glow over Night, as on the website's account pages. */
const NIGHT = 'radial-gradient(120% 140% at 80% 30%, rgb(106 0 244 / 0.7) 0%, transparent 100%), #11042c';

/**
 * Sign-in and public pages (the app's sign-in, the admin panel), the same as the website's account
 * pages (apps/new-website auth-shell): two rounded panels with a 12px gutter on the page colour.
 *
 * - Left: the details panel on the Night gradient, with the white lockup, a two-tone headline
 *   (`headline`, then `accent` in violet), the lead and the waves. Text only: no cards or pictures.
 * - Right: the plain white form panel, with the form centred and a bottom bar (copyright, then
 *   `foot`, such as the office server line).
 *
 * The form comes first in the HTML, so keyboard and screen-reader users reach it first; the details
 * panel shows on the left. Below 900px wide only the form shows, with the colour logo on top. Sizes
 * follow the window's height, so a laptop screen fits without a scrollbar.
 */
export function SplitLayout({ headline, accent, lead, foot, children }: { headline: string; accent?: string; lead: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-screen grid-cols-1 gap-3 bg-bg p-3 min-[901px]:grid-cols-[minmax(0,1fr)_clamp(520px,42vw,760px)]">
      <main className="flex min-w-0 flex-col rounded-modal bg-surface-1 p-5 min-[601px]:py-[clamp(12px,2.4vh,24px)] min-[601px]:pr-8 min-[601px]:pl-6">
        <div className="flex min-h-10 items-center justify-center min-[901px]:hidden">
          <LogoLockup height={28} />
        </div>
        <div className="mx-auto my-8 flex w-full max-w-[480px] flex-1 flex-col justify-start min-[901px]:my-[clamp(4px,2.4vh,24px)] min-[901px]:justify-center">
          {children}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-caption font-medium text-fg-3 min-[901px]:pl-2">
          <span>© {new Date().getFullYear()} MobPilot</span>
          {foot}
        </footer>
      </main>
      <aside
        aria-label="About MobPilot"
        className="relative isolate order-first hidden min-w-0 flex-col gap-8 overflow-hidden rounded-modal px-[clamp(32px,4vw,64px)] py-[clamp(24px,5vh,56px)] text-white min-[901px]:flex"
        style={{ background: NIGHT }}
      >
        <LogoLockup inverse height={32} />
        <div className="my-auto grid gap-5 pb-[17.6vh]">
          <h2 className="text-[clamp(32px,min(3.2vw,6vh),56px)] leading-[1.15] font-extrabold tracking-[-0.025em] text-balance break-words">
            <span className="block">{headline}</span>
            {accent && <span className="block text-[var(--mobp-violet-300)]">{accent}</span>}
          </h2>
          <div className="max-w-[520px] text-body font-medium text-[#b3aecb] min-[1200px]:text-[18px] min-[1200px]:leading-7">{lead}</div>
        </div>
        <img src={wavesBand} alt="" aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[22vh] w-full" />
      </aside>
    </div>
  );
}

/** The form panel's heading and lead: the page's h1. */
export function SplitHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <h1 className="text-[clamp(28px,4vh,40px)] leading-[1.2] font-bold tracking-[-0.02em] text-balance">{title}</h1>
      {children && <p className="mt-2 text-body font-medium text-fg-2">{children}</p>}
    </div>
  );
}
