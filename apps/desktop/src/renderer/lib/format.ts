export function timeAgo(iso?: string): string {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function clockTime(iso?: string): string {
  return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

export function duration(ms?: number): string {
  if (ms === undefined) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** "1 bug", "3 bugs". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A token count short enough for one line: "850", "9.5K", "184K", "1.2M". */
export function tokenCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 9950) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  if (n < 999_500) return `${Math.round(n / 1000)}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** Every kind of token, for a hover: "Input 1,204 · output 3,410 · cache read 170,000 · cache write 9,500". */
export function tokenBreakdown(t: { input: number; output: number; cacheRead: number; cacheWrite: number }): string {
  const n = (v: number): string => v.toLocaleString('en');
  return `Input ${n(t.input)} · output ${n(t.output)} · cache read ${n(t.cacheRead)} · cache write ${n(t.cacheWrite)}`;
}

/** "$0.064" below a dollar, "$4.70" from one. */
export function usd(n: number): string {
  return `$${n.toFixed(n >= 1 ? 2 : 3)}`;
}

/**
 * What turns cost, when some ran on a model MobPilot has no price for (`unpriced`): those are never counted as
 * free. "$1.20", "$1.20, plus 2 turns without a price", or "No price for this model" when none had one.
 */
export function costSoFar(costUsd: number, unpriced = 0): string {
  if (!unpriced) return usd(costUsd);
  if (!costUsd) return 'No price for this model';
  return `${usd(costUsd)}, plus ${plural(unpriced, 'turn')} without a price`;
}
