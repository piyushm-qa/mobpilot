import type { MobScript } from '@mobpilot/shared';

/**
 * Returns a deep copy of the script with every `${name}` placeholder in string
 * fields replaced by the matching `params` value. Unknown placeholders are left
 * verbatim. Non-string fields are untouched.
 */
export function substituteParams(script: MobScript): MobScript {
  const params = script.params ?? {};
  const sub = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(/\$\{(\w+)\}/g, (match, key: string) => params[key] ?? match);
    }
    if (Array.isArray(value)) return value.map(sub);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, sub(v)]),
      );
    }
    return value;
  };
  return sub(script) as MobScript;
}
