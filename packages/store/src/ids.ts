import { randomBytes } from 'node:crypto';

/** Sortable, URL-safe id: base36 time + random suffix, e.g. "run_m3k9x2_a8f3c1". */
export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

const SAFE = /^[A-Za-z0-9_-]{1,80}$/;

export class InvalidSegmentError extends Error {
  constructor(segment: string) {
    super(`invalid id: ${JSON.stringify(segment).slice(0, 100)}`);
    this.name = 'InvalidSegmentError';
  }
}

/** Guards every id that becomes part of a filesystem path (no traversal). */
export function safeSegment(segment: string): string {
  if (!SAFE.test(segment)) throw new InvalidSegmentError(segment);
  return segment;
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = 'NotFoundError';
  }
}
