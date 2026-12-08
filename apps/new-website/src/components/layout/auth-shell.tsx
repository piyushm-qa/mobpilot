import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { IconBack } from "@/components/icons";
import { cn } from "@/lib/utils";
import { Brand } from "./brand";
import s from "./auth.module.css";

/** The details panel's copy: a two-tone headline (two short sentences) and one lead line. */
export type AuthSide = { line1: string; line2: string; lead: string };
/** Where the form panel's back link goes: the landing page, or sign-in from the password pages. */
export type AuthBack = { href: string; label: string };

/**
 * The account pages' two-panel shell (MobPilot Design System), a Server Component with no client code.
 *
 * - Left (visually; the form comes first in the HTML so keyboard and screen-reader users reach it
 *   first): the details panel on the Night gradient, with the white lockup, the two-tone headline,
 *   the lead and the waves on dark. Text only, by the product owner's decision: no cards or
 *   illustrations.
 * - Right: the plain white form panel (no waves), with a top bar (back link; on phones a back arrow
 *   with the colour logo centred), the page's form, and a bottom bar (copyright, terms, privacy).
 *
 * Each page renders it with its own copy, so it is not in the (auth) layout.
 */
export function AuthShell({ side, back, children }: { side: AuthSide; back: AuthBack; children: ReactNode }) {
  return (
    <div className={s.page}>
      <main className={s.shell}>
        <section className={cn(s.panel, s["form-panel"])}>
          <div className={s["panel-top"]}>
            <Link href={back.href} className={s["back-link"]}>
              <IconBack />
              <span className={s["back-label"]}>{back.label}</span>
            </Link>
            {/* A wrapper, because Brand's own utility classes would override display: none. */}
            <span className={s["panel-brand"]}>
              <Brand gradientId="mp-logo-auth" />
            </span>
          </div>
          <div className={s["form-wrap"]}>{children}</div>
          <footer className={s["panel-foot"]}>
            <span>© 2026 MobPilot</span>
            <nav aria-label="Legal">
              <Link href="/terms">Terms of service</Link>
              <Link href="/privacy">Privacy policy</Link>
            </nav>
          </footer>
        </section>
        <aside className={cn(s.panel, s["side-panel"])} aria-label="About MobPilot">
          <Link href="/" className={s["side-brand"]} aria-label="MobPilot home">
            <Image src="/brand/mobpilot-logo-horizontal-white.svg" alt="" width={138} height={32} unoptimized />
          </Link>
          <div className={s["side-copy"]}>
            <h2 className={s["side-title"]}>
              <span>{side.line1}</span> <span className={s.tone}>{side.line2}</span>
            </h2>
            <p className={s["side-lead"]}>{side.lead}</p>
          </div>
        </aside>
      </main>
    </div>
  );
}

/** Each account page's details copy, the same as the static site's (apps/website). */
export const AUTH_SIDE = {
  signin: { line1: "Your whole QA team.", line2: "One workspace.", lead: "Requirements, test cases, runs and bugs for every project, shared with the people who need them." },
  signup: { line1: "Test every requirement.", line2: "Ship with proof.", lead: "MobPilot reads your PRD, tests your app on your own phones, emulators and browsers, and files every bug with screenshots and video." },
  forgot: { line1: "Locked out?", line2: "Back in two steps.", lead: "We email you a link. Choose a new password, then sign in." },
  reset: { line1: "Same projects.", line2: "New password.", lead: "Your organization, projects and test history stay as they are." },
  verify: { line1: "One click to confirm.", line2: "Then add your team.", lead: "The link in your email works once and expires in 24 hours. Then sign in and create your organization." },
} satisfies Record<string, AuthSide>;

export const BACK_HOME: AuthBack = { href: "/", label: "Back to home" };
export const BACK_SIGNIN: AuthBack = { href: "/signin", label: "Back to sign in" };
