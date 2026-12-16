/**
 * Updates from the office server, as the window sees them (apps/desktop/src/main/updater).
 * The main process checks, downloads and verifies; the window only shows the state and asks to install.
 */

/**
 * - `unavailable`: this copy has no office server or no release key (development builds).
 * - `idle`: up to date, or not checked yet.
 * - `downloading` → `ready` (downloaded and verified) → `installing`.
 * - `failed`: the last download or install failed; `problem` says why. The next check tries again.
 */
export type UpdateStatus = 'unavailable' | 'idle' | 'downloading' | 'ready' | 'installing' | 'failed';

export interface UpdateOffer {
  version: string;
  /** The admin marked it required: MobPilot can't be used until it is installed. */
  required: boolean;
  notes: string | null;
  size: number;
}

export interface UpdateView {
  /** The running version. */
  current: string;
  status: UpdateStatus;
  /** A check is on its way. */
  checking: boolean;
  /** When the office server last answered a check. */
  checkedAt?: number;
  offer?: UpdateOffer;
  progress?: { received: number; total: number };
  /** The last failure, in plain words. */
  problem?: string;
  /**
   * This copy can't install the update by itself: a portable copy, or Ubuntu without pkexec or after
   * the password prompt was refused. `command` is the terminal command; `download` the download page.
   */
  manual?: { command?: string; download?: string };
  /** What happened to the update started before this launch, until the person dismisses it. */
  outcome?: { kind: 'updated' | 'not_finished'; version: string };
}

/** The release version format the office server accepts (apps/new_api/src/helpers/versions.ts). */
export const VERSION_PATTERN = /^\d{1,9}(\.\d{1,9}){0,3}$/;

export function parseVersion(v: unknown): number[] | null {
  if (typeof v !== 'string' || !VERSION_PATTERN.test(v)) return null;
  return v.split('.').map(Number);
}

/** Below zero when a is older than b; missing parts count as 0 (4.1 = 4.1.0). Null when either isn't a version. */
export function compareVersions(a: string, b: string): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}
