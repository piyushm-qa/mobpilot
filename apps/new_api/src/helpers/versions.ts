/**
 * App versions (.claude/docs/force-update.md "Comparing and validating versions").
 *
 * Compare numerically, segment by segment: as strings "2.0.10" < "2.0.9" is true, which is wrong.
 * A missing segment counts as 0 ("1.2" equals "1.2.0"). Anything that fails the pattern, such as
 * "1.0.0-beta", "v1.2.0" or "", is unknown (null), never 0.0.0, so an unidentified client is
 * never treated as old (blocked) or new.
 */

/** At most 4 segments of at most 9 digits each, so every segment is a safe integer. */
export const VERSION_PATTERN = /^\d{1,9}(\.\d{1,9}){0,3}$/;

export type Version = number[];

export const parseVersion = (value: unknown): Version | null =>
  typeof value === "string" && VERSION_PATTERN.test(value) ? value.split(".").map(Number) : null;

export const compareVersions = (a: Version, b: Version): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
};

/** True only when both parse and a is strictly newer than b. */
export const isNewer = (a: unknown, b: unknown): boolean => {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  return Boolean(pa && pb && compareVersions(pa, pb) > 0);
};

/** True only when both parse and a is strictly older than b; an unknown version is never "below". */
export const versionBelow = (a: unknown, b: unknown): boolean => {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  return Boolean(pa && pb && compareVersions(pa, pb) < 0);
};
