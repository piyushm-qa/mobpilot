import { AuthShell } from "@/components/layout/auth-shell";

/**
 * Sign-up, sign-in, email verification and password reset share the two-panel shell. Their pages
 * hold no per-user data and are pre-rendered at build time; each form is a client island posting to
 * a Server Action.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <AuthShell>{children}</AuthShell>;
}
