import type { FastifyReply } from 'fastify';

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
  const onClose = (): void => {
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
    raw.off('close', onClose);
    raw.end();
  }
}
