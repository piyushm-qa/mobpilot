import type { Tone } from '@mobpilot/ui';
import type { FileDto, RecordKind } from './types';

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatDate = (iso: string | null | undefined) => (iso ? dateFormat.format(new Date(iso)) : '—');
export const formatDateTime = (iso: string | null | undefined) => (iso ? timeFormat.format(new Date(iso)) : '—');

/** "Just now", "5 minutes ago", "3 hours ago", "2 days ago", then the date. */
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

/** 1 minute 5 seconds, 12 seconds, 850 ms. */
export const formatDuration = (ms: unknown): string => {
  const n = typeof ms === 'number' && Number.isFinite(ms) ? ms : null;
  if (n === null) return '—';
  if (n < 1000) return `${Math.round(n)} ms`;
  const seconds = Math.round(n / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
};

export const PLATFORM_NAME: Record<string, string> = { android: 'Android', ios: 'iOS', web: 'Web', mobile: 'Android and iOS' };
export const platformName = (p: string | null | undefined) => (p ? (PLATFORM_NAME[p] ?? p.charAt(0).toUpperCase() + p.slice(1)) : '—');

export const KIND_LABEL: Record<RecordKind, { one: string; many: string }> = {
  test_case: { one: 'test case', many: 'Test cases' },
  bug: { one: 'bug', many: 'Bugs' },
  script: { one: 'script', many: 'Scripts' },
  run: { one: 'run', many: 'Runs' },
  pass: { one: 'test pass', many: 'Test passes' },
};

/** A status word as people read it: "still-failing" → "Still failing". */
export const humanize = (value: string | null | undefined): string => {
  if (!value) return '—';
  const words = value.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const STATUS_TONE: Record<string, Tone> = {
  passed: 'success',
  fixed: 'success',
  closed: 'success',
  done: 'success',
  failed: 'danger',
  error: 'danger',
  'still-failing': 'danger',
  open: 'warning',
  blocked: 'warning',
  filed: 'info',
  pending: 'info',
  running: 'running',
  queued: 'queued',
  draft: 'neutral',
  cancelled: 'neutral',
  skipped: 'skipped',
};
export const statusTone = (status: string | null | undefined): Tone => (status ? (STATUS_TONE[status.toLowerCase()] ?? 'neutral') : 'neutral');

const LEVEL_TONE: Record<string, Tone> = { critical: 'danger', high: 'warning', medium: 'info', low: 'neutral' };
export const levelTone = (level: string | null | undefined): Tone => (level ? (LEVEL_TONE[level.toLowerCase()] ?? 'neutral') : 'neutral');

/** How a file is shown: a picture, a player, or a download. */
export const fileView = (f: Pick<FileDto, 'kind' | 'mime'>): 'image' | 'video' | 'download' => {
  const mime = (f.mime ?? '').toLowerCase();
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (!mime && f.kind === 'screenshot') return 'image';
  if (!mime && f.kind === 'video') return 'video';
  return 'download';
};

export const FILE_KIND_LABEL: Record<string, string> = {
  screenshot: 'Screenshot',
  video: 'Video',
  trace: 'Trace',
  log: 'Log',
  report: 'Report',
  document: 'Document',
};

/** The name a file shows: its label, its file name, or its kind. */
export const fileTitle = (f: Pick<FileDto, 'label' | 'file_name' | 'kind'>) => f.label?.trim() || f.file_name?.trim() || FILE_KIND_LABEL[f.kind] || 'File';

// ------------------------------------------------------------------ reading the app's JSON safely

/** A string field of the app's JSON, or '' (numbers are written out; anything else is ignored). */
export const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '');

/** A list of strings from the app's JSON (other entries dropped). */
export const textList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((v) => text(v)).filter((v) => v.trim() !== '') : [];

/** An object field of the app's JSON, or {}. */
export const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** A list of objects from the app's JSON. */
export const objList = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)) : [];

/** An http(s) link from the app's JSON, else null, so a javascript: or data: link is never rendered. */
export const safeLink = (value: unknown): string | null => {
  const s = text(value).trim();
  if (!s) return null;
  try {
    const url = new URL(s);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};
