/**
 * Sign-up, sign-in, email verification and password reset. Each page renders the two-panel
 * AuthShell itself, with its own details copy and back link (components/layout/auth-shell.tsx).
 * The pages hold no per-user data and are pre-rendered at build time; each form is a client island
 * posting to a Server Action.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return children;
}
