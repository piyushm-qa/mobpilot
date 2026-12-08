import { useCallback, useState } from 'react';

export type Errors<K extends string> = Partial<Record<K, string | false | undefined>>;

/**
 * Form validation that stays quiet until the first submit attempt, then shows
 * every error live (and clears each one as soon as the field is fixed).
 */
export function useValidation<K extends string>(errors: Errors<K>) {
  const [shown, setShown] = useState(false);
  const list = Object.values(errors).filter(Boolean) as string[];

  /** Call on submit: returns true when the form may be sent; otherwise reveals errors and focuses the first one. */
  const check = useCallback((): boolean => {
    setShown(true);
    if (list.length === 0) return true;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.mp-invalid input, .mp-invalid textarea, .mp-invalid select, .mp-invalid [data-field]')?.focus();
    });
    return false;
  }, [list.length]);

  return {
    err: (k: K): string | undefined => (shown ? (errors[k] || undefined) : undefined),
    check,
    count: shown ? list.length : 0,
    reset: () => setShown(false),
  };
}

export const rules = {
  required: (v: string | undefined, label: string) => (!v || !v.trim() ? `${label} is required` : undefined),
  packageName: (v: string) => (/^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/.test(v.trim()) ? undefined : 'Use a package name like com.example.app'),
  bundleId: (v: string) => (/^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(v.trim()) && v.trim().length <= 155 ? undefined : 'Use a bundle ID like com.example.app'),
  url: (v: string) => {
    try { const u = new URL(v.trim()); return /^https?:$/.test(u.protocol) ? undefined : 'Must start with http:// or https://'; }
    catch { return 'Enter a full URL, e.g. https://staging.example.com'; }
  },
  email: (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? undefined : 'Enter a valid email address'),
  max: (v: string | undefined, n: number, label: string) => ((v?.length ?? 0) > n ? `${label} is too long: ${(v ?? '').length.toLocaleString()} of max ${n.toLocaleString()} characters` : undefined),
};

/** First non-empty message, so a field shows one error at a time. */
export const first = (...msgs: (string | undefined | false)[]): string | undefined => msgs.find(Boolean) || undefined;
