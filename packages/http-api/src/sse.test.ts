import { describe, it, expect } from 'vitest';
import type { FastifyReply } from 'fastify';
import { sendSse } from './sse';

// Minimal stand-in for a Fastify reply: a `raw` object exposing only the
// http.ServerResponse members that sendSse uses.
function fakeReply(): { reply: FastifyReply; chunks: string[] } {
  const chunks: string[] = [];
  const raw = {
    headersSent: false,
    writeHead(): void {},
    write(chunk: string): void {
      chunks.push(chunk);
    },
    end(): void {},
    on(): void {},
  };
  return { reply: { raw } as unknown as FastifyReply, chunks };
}

describe('sendSse', () => {
  it('writes each item from the source as an SSE data frame', async () => {
    const { reply, chunks } = fakeReply();
    async function* source(): AsyncGenerator<{ n: number }> {
      yield { n: 1 };
      yield { n: 2 };
    }
    await sendSse(reply, source());
    const body = chunks.join('');
    expect(body).toContain('data: {"n":1}\n\n');
    expect(body).toContain('data: {"n":2}\n\n');
  });
});
