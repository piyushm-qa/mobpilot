import type { ServerResponse } from 'node:http';
import type { FastifyReply } from 'fastify';

/** The open streams of each HTTP server. A stream never ends on its own and a server's close() waits for every
 *  open response: an open window kept MobPilot from quitting until closeSseStreams ended them. */
const openStreams = new WeakMap<object, Set<ServerResponse>>();

/** Ends every stream still open on this HTTP server. Call it before closing the server. */
export function closeSseStreams(server: object): void {
  for (const raw of openStreams.get(server) ?? []) raw.destroy();
}

/**
 * Streams an async iterable to the client as Server-Sent Events. The caller
 * must have already invoked `reply.hijack()`. When the client disconnects,
 * the source iterator's `return()` runs so upstream resources are released.
 */
export async function sendSse(
  reply: FastifyReply,
  source: AsyncIterable<unknown>,
): Promise<void> {
  const raw = reply.raw;
  if (!raw.headersSent) {
    // Hijacked replies skip Fastify's header handling, so carry over what hooks
    // already set — notably @fastify/cors' Access-Control-Allow-Origin. Without
    // it the renderer (localhost:5173 / file://) is cross-origin, EventSource
    // fails CORS and closes for good: live updates silently stop.
    const inherited: Record<string, string | string[] | number> = {};
    for (const [k, v] of Object.entries(reply.getHeaders())) if (v !== undefined) inherited[k] = v;
    raw.writeHead(200, {
      ...inherited,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    // Send headers now so EventSource opens immediately, not at the first event/ping.
    raw.flushHeaders();
  }
  const iterator = source[Symbol.asyncIterator]();
  const server = reply.server?.server as object | undefined; // undefined only for the stand-in replies of unit tests
  const streams = server ? (openStreams.get(server) ?? new Set<ServerResponse>()) : undefined;
  if (server && streams) { openStreams.set(server, streams); streams.add(raw); }
  const onClose = (): void => {
    streams?.delete(raw);
    void iterator.return?.(undefined);
  };
  raw.on('close', onClose);
  try {
    while (true) {
      const { value, done } = await iterator.next();
      if (done) break;
      raw.write(`data: ${JSON.stringify(value)}\n\n`);
    }
  } catch (err) {
    if (!raw.writableEnded) {
      raw.write(`event: error\ndata: ${JSON.stringify(String(err))}\n\n`);
    }
  } finally {
    streams?.delete(raw);
    raw.off('close', onClose);
    raw.end();
  }
}
