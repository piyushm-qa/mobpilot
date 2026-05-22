import { describe, it, expect } from 'vitest';
import type { FastifyReply } from 'fastify';
import { sendSse } from './sse';

// Minimal stand-in for a Fastify reply: a `raw` object exposing only the
// http.ServerResponse members that sendSse uses. `fireClose` triggers the
// registered 'close' handler so the disconnect path can be tested.
function fakeReply(): {
  reply: FastifyReply;
  chunks: string[];
  fireClose: () => void;
} {
  const chunks: string[] = [];
  let closeHandler: (() => void) | null = null;
  const raw = {
    headersSent: false,
    writableEnded: false,
    writeHead(): void {},
    write(chunk: string): void {
      chunks.push(chunk);
    },
    end(): void {},
    on(event: string, fn: () => void): void {
      if (event === 'close') closeHandler = fn;
    },
    off(): void {},
  };
  return {
    reply: { raw } as unknown as FastifyReply,
    chunks,
    fireClose: (): void => closeHandler?.(),
  };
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

  it('stops the source generator when the client disconnects', async () => {
    const { reply, fireClose } = fakeReply();
    let cleanedUp = false;
    async function* infinite(): AsyncGenerator<{ n: number }> {
      try {
        let n = 0;
        while (true) {
          yield { n: n++ };
          await new Promise((r) => setTimeout(r, 2));
        }
      } finally {
        cleanedUp = true;
      }
    }
    const done = sendSse(reply, infinite());
    await new Promise((r) => setTimeout(r, 10));
    fireClose();
    await done;
    expect(cleanedUp).toBe(true);
  });

  it('writes an error frame when the source throws', async () => {
    const { reply, chunks } = fakeReply();
    async function* boom(): AsyncGenerator<never> {
      throw new Error('stream failed');
    }
    await sendSse(reply, boom());
    const body = chunks.join('');
    expect(body).toContain('event: error');
    expect(body).toContain('stream failed');
  });
});
