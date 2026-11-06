import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyServerOptions } from 'fastify';
import { redactUrl } from '@mobpilot/shared';

const KEEP_DAYS = 14;

/**
 * Fastify/pino logger options: JSON lines to `<logDir>/api-YYYY-MM-DD.log`.
 * Request URLs are logged with token-like query values masked; headers are not
 * logged at all. Without a logDir (tests), logging is off.
 */
export function loggerOptions(logDir: string | undefined, today = new Date()): FastifyServerOptions['logger'] {
  if (!logDir) return false;
  mkdirSync(logDir, { recursive: true });
  pruneOldLogs(logDir, today);
  return {
    level: 'info',
    file: join(logDir, `api-${today.toISOString().slice(0, 10)}.log`),
    serializers: {
      req: (req: { method: string; url: string; id: string }) => ({ id: req.id, method: req.method, url: redactUrl(req.url) }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
  } as FastifyServerOptions['logger'];
}

/** Deletes api-*.log files older than KEEP_DAYS (one file per day is the rotation). */
export function pruneOldLogs(logDir: string, today = new Date()): void {
  const cutoff = today.getTime() - KEEP_DAYS * 24 * 3600_000;
  for (const name of readdirSync(logDir)) {
    if (!/^api-\d{4}-\d{2}-\d{2}\.log$/.test(name)) continue;
    const p = join(logDir, name);
    try { if (statSync(p).mtimeMs < cutoff) rmSync(p, { force: true }); } catch { /* best effort */ }
  }
}
