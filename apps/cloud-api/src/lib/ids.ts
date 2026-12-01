import { randomBytes } from 'node:crypto';

/**
 * Same id style as the desktop app (`prefix_<base36 time>_<hex>`, packages/store/src/ids.ts),
 * with 8 random bytes instead of 4, as planned for synced data (data model section 2).
 */
export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(8).toString('hex')}`;
}
