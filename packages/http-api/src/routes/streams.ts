import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import type { EventBus } from '@mobpilot/webhooks';
import type { DeviceEvent, LogFilter, LogLevel } from '@mobpilot/shared';
import { sendSse } from '../sse';

interface LogQuery {
  level?: LogLevel;
  tag?: string;
  process?: string;
  message?: string;
}

function toLogFilter(q: LogQuery): LogFilter {
  const filter: LogFilter = {};
  if (q.level) filter.level = q.level;
  if (q.tag) filter.tag = q.tag;
  if (q.message) filter.message = q.message;
  if (q.process) {
    const pid = Number(q.process);
    if (!Number.isNaN(pid)) filter.process = pid;
  }
  return filter;
}

export interface StreamOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
}

/**
 * Yields current device state as `device.connected` events, then streams
 * future events from the shared EventBus.  This ensures SSE clients that
 * connect after the singleton feeder's first poll still see current devices.
 */
async function* currentAndFuture(
  engine: DeviceEngine,
  bus: EventBus,
): AsyncGenerator<DeviceEvent> {
  const devices = await engine.listDevices();
  for (const d of devices) {
    yield { type: 'device.connected', deviceId: d.id, timestamp: new Date().toISOString() };
  }
  yield* bus.watch();
}

export function registerStreamRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
  bus: EventBus,
  opts: StreamOptions,
): void {
  app.get<{ Params: { id: string }; Querystring: LogQuery }>(
    '/api/v1/devices/:id/logs',
    (req, reply) => {
      reply.hijack();
      void sendSse(reply, engine.streamLogcat(req.params.id, toLogFilter(req.query)));
    },
  );

  app.get<{ Params: { id: string }; Querystring: { package?: string } }>(
    '/api/v1/devices/:id/metrics',
    (req, reply) => {
      reply.hijack();
      void sendSse(reply, engine.streamMetrics(req.params.id, req.query.package, opts.metricsIntervalMs));
    },
  );

  app.get('/api/v1/events', (_req, reply) => {
    reply.hijack();
    void sendSse(reply, currentAndFuture(engine, bus));
  });
}
