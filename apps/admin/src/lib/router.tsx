import { useEffect, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

/*
 * A small router for the panel's few pages: paths under /admin, the browser's back and forward,
 * and links that navigate without reloading. No dependency needed for five pages.
 */

export const BASE = '/admin';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
if (typeof window !== 'undefined') window.addEventListener('popstate', notify);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The path inside the panel, e.g. "/users" for /admin/users. */
const current = () => {
  const p = window.location.pathname;
  const inside = p.startsWith(BASE) ? p.slice(BASE.length) : p;
  return inside.replace(/\/+$/, '') || '/';
};

export const usePath = () => useSyncExternalStore(subscribe, current);

export const navigate = (to: string, { replace = false } = {}) => {
  const url = `${BASE}${to === '/' ? '/' : to}`;
  if (url === window.location.pathname + window.location.search) return;
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
  window.scrollTo(0, 0);
  notify();
};

/** A link inside the panel. Ctrl/middle click still opens a new tab. */
export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={`${BASE}${to}`} onClick={handle} {...rest} />;
}

/** Sends the browser to another panel path once (for redirects inside render). */
export function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}

/** Sets the document title, "Users · MobPilot admin". */
export const useTitle = (title: string) => {
  useEffect(() => {
    document.title = title ? `${title} · MobPilot admin` : 'MobPilot admin';
  }, [title]);
};
