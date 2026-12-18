import type { Tone } from '@mobpilot/ui';
import type { Organization, OrgRole, OrgStatus, Release, UserStatus } from './types';

export const STATUS: Record<UserStatus, { label: string; tone: Tone; hint: string }> = {
  active: { label: 'Active', tone: 'success', hint: 'Signed in and chose their own password' },
  pending: { label: 'Waiting for approval', tone: 'info', hint: 'Signed up on the website and confirmed their email. Approve them to let them use MobPilot' },
  unconfirmed: { label: 'Email not confirmed', tone: 'neutral', hint: 'Signed up on the website but has not confirmed their email yet' },
  waiting: { label: 'Waiting for first sign-in', tone: 'info', hint: 'Has a temporary password and has not chosen their own yet' },
  email_not_sent: { label: 'Email not sent', tone: 'warning', hint: 'The invite email could not be sent. Send a new password to try again' },
  access_off: { label: 'Access off', tone: 'neutral', hint: 'Cannot sign in to the MobPilot app' },
  disabled: { label: 'Disabled', tone: 'danger', hint: 'Cannot sign in anywhere' },
};

export const PLATFORM: Record<string, string> = { win32: 'Windows', linux: 'Ubuntu', darwin: 'macOS' };
export const platformName = (platform: string | null | undefined, arch?: string) =>
  platform ? `${PLATFORM[platform] ?? platform}${arch && arch !== 'x64' ? ` (${arch})` : ''}` : '—';

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatDate = (iso: string | null | undefined) => (iso ? dateFormat.format(new Date(iso)) : '—');
export const formatDateTime = (iso: string | null | undefined) => (iso ? timeFormat.format(new Date(iso)) : '—');

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago", then the date. */
export const timeAgo = (iso: string | null | undefined, now = Date.now()): string => {
  if (!iso) return 'Never';
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  return formatDate(iso);
};

/** Live, Draft, Replaced (published earlier, a newer one is live) or Withdrawn. */
export const releaseState = (r: Release): { label: string; tone: Tone } => {
  if (r.status === 'draft') return { label: r.uploaded ? 'Draft, ready to publish' : 'Draft, file missing', tone: 'neutral' };
  if (r.status === 'withdrawn') return { label: 'Withdrawn', tone: 'danger' };
  return r.is_latest ? { label: 'Live', tone: 'success' } : { label: 'Replaced', tone: 'neutral' };
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Same rules as the server (supabase/functions/api/lib/versions.ts): up to four numbers, no labels. */
const VERSION = /^\d{1,9}(\.\d{1,9}){0,3}$/;

/** -1, 0 or 1; null when either is not a version the server accepts. */
export const compareVersions = (a: string | null | undefined, b: string | null | undefined): number | null => {
  if (!a || !b || !VERSION.test(a) || !VERSION.test(b)) return null;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
};

export const ORG_STATUS: Record<OrgStatus, string> = { trial: 'Free trial', active: 'Active', suspended: 'Suspended' };
export const ORG_ROLE: Record<OrgRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

/**
 * An organization's status as one line: "Free trial · 9 days left", "Free trial ended 3 days ago",
 * "Active", "Suspended". The trial end is shown, never enforced: the admin decides.
 */
export const orgState = (o: Pick<Organization, 'status' | 'trial_days_left' | 'trial_ends_at'>): { label: string; tone: Tone } => {
  if (o.status === 'suspended') return { label: 'Suspended', tone: 'danger' };
  if (o.status === 'active') return { label: 'Active', tone: 'success' };
  const left = o.trial_days_left;
  if (left === null) return { label: 'Free trial', tone: 'info' };
  if (left > 1) return { label: `Free trial · ${left} days left`, tone: left <= 3 ? 'warning' : 'info' };
  if (left === 1) return { label: 'Free trial · last day', tone: 'warning' };
  const ago = Math.max(0, -left);
  return { label: ago === 0 ? 'Free trial ended today' : `Free trial ended ${plural(ago, 'day')} ago`, tone: 'warning' };
};
