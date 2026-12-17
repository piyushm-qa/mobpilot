import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, onSignedOut, refreshSession, setAccessToken, signOutOnServer, Unreachable } from './http';
import type { Me } from './types';

/*
 * The admin's session in the panel. On load it asks the server for a new access token with the
 * refresh cookie; "can't reach" keeps the admin on a retry screen instead of signing them out.
 */

export type SessionState =
  | { status: 'starting' }
  | { status: 'signed_out'; notice?: string }
  | { status: 'unreachable' }
  | { status: 'signed_in'; me: Me };

/** The second step of an admin sign-in: a 6-digit code was emailed (ADMIN_SIGNIN_CODE on the server). */
export interface CodeChallenge {
  challenge: string;
  expires_in: number;
  email_hint: string;
}

interface SessionApi {
  state: SessionState;
  /** Signs in, or answers with a code challenge when the server emails a code first. */
  signIn: (email: string, password: string) => Promise<CodeChallenge | null>;
  /** Finishes a sign-in with the emailed code. */
  verifyCode: (challenge: string, code: string) => Promise<void>;
  /** Emails a new code for the same sign-in. */
  resendCode: (challenge: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Loads the admin again (after changing the password). */
  reload: () => Promise<void>;
  retry: () => void;
}

const SessionContext = createContext<SessionApi | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'starting' });

  const loadMe = useCallback(async () => {
    const me = await api<Me>('/api/admin/me');
    setState({ status: 'signed_in', me });
  }, []);

  const start = useCallback(async () => {
    setState({ status: 'starting' });
    try {
      if ((await refreshSession()) === 'signed_out') {
        setState({ status: 'signed_out' });
        return;
      }
      await loadMe();
    } catch (error) {
      if (error instanceof Unreachable) setState({ status: 'unreachable' });
      else setState({ status: 'signed_out' });
    }
  }, [loadMe]);

  useEffect(() => {
    onSignedOut(() => setState({ status: 'signed_out', notice: 'Your session has ended. Sign in again.' }));
    void start();
    return () => onSignedOut(null);
  }, [start]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const data = await api<{ access_token?: string } & Partial<CodeChallenge> & { code_required?: boolean }>('/api/auth/signin', {
        method: 'POST',
        body: { email, password, client: 'admin_web' },
        noRetry: true,
      });
      if (data.code_required && data.challenge) {
        return { challenge: data.challenge, expires_in: data.expires_in ?? 600, email_hint: data.email_hint ?? '' };
      }
      setAccessToken(data.access_token ?? null);
      await loadMe();
      return null;
    },
    [loadMe],
  );

  const verifyCode = useCallback(
    async (challenge: string, code: string) => {
      const data = await api<{ access_token: string }>('/api/auth/signin/verify-code', {
        method: 'POST',
        body: { challenge, code, client: 'admin_web' },
        noRetry: true,
      });
      setAccessToken(data.access_token);
      await loadMe();
    },
    [loadMe],
  );

  const resendCode = useCallback(async (challenge: string) => {
    await api('/api/auth/signin/resend-code', { method: 'POST', body: { challenge }, noRetry: true });
  }, []);

  const signOut = useCallback(async () => {
    await signOutOnServer();
    // A fresh page drops everything this session loaded.
    window.location.assign('/admin/');
  }, []);

  const value = useMemo<SessionApi>(
    () => ({ state, signIn, verifyCode, resendCode, signOut, reload: loadMe, retry: () => void start() }),
    [state, signIn, verifyCode, resendCode, signOut, loadMe, start],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = (): SessionApi => {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
};

/** The signed-in admin (only inside the signed-in shell). */
export const useMe = (): Me => {
  const { state } = useSession();
  if (state.status !== 'signed_in') throw new Error('useMe while not signed in');
  return state.me;
};

export const can = (me: Me, permission: string) => me.is_super_admin || me.permissions.includes(permission);

export { ApiError };
