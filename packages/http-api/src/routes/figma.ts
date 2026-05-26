import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { type FigmaClient, compareImages } from '@mobpilot/figma-diff';

type Reference =
  | { kind: 'base64'; data: string }
  | { kind: 'figma'; fileKey: string; nodeId: string };

interface DiffBody {
  deviceId: string;
  reference: Reference;
}

function isReference(value: unknown): value is Reference {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v['kind'] === 'base64') return typeof v['data'] === 'string';
  if (v['kind'] === 'figma') {
    return typeof v['fileKey'] === 'string' && typeof v['nodeId'] === 'string';
  }
  return false;
}

export function registerFigmaRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
  figma: FigmaClient | undefined,
): void {
  app.get('/api/v1/figma/status', async () => {
    return { configured: figma !== undefined };
  });

  app.get<{ Params: { key: string } }>(
    '/api/v1/figma/files/:key/frames',
    async (req, reply) => {
      if (!figma) {
        return reply.status(503).send({ error: 'figma token not configured' });
      }
      try {
        const frames = await figma.listFrames(req.params.key);
        return { frames };
      } catch (e) {
        return reply.status(502).send({ error: (e as Error).message });
      }
    },
  );

  app.get<{ Params: { key: string } }>(
    '/api/v1/figma/files/:key/flows',
    async (req, reply) => {
      if (!figma) {
        return reply.status(503).send({ error: 'figma token not configured' });
      }
      try {
        const flows = await figma.listFlows(req.params.key);
        return { flows };
      } catch (e) {
        return reply.status(502).send({ error: (e as Error).message });
      }
    },
  );

  app.get<{ Params: { key: string; nodeId: string } }>(
    '/api/v1/figma/files/:key/nodes/:nodeId/image',
    async (req, reply) => {
      if (!figma) {
        return reply.status(503).send({ error: 'figma token not configured' });
      }
      const png = await figma.getImage(req.params.key, req.params.nodeId);
      return reply.type('image/png').send(png);
    },
  );

  app.post<{ Body: DiffBody }>('/api/v1/visual-diff', async (req, reply) => {
    const body = req.body;
    if (body === null || typeof body !== 'object' || Array.isArray(body)
        || typeof body.deviceId !== 'string'
        || !isReference(body.reference)) {
      return reply.status(400).send({
        error: 'body must be { deviceId, reference: { kind: "base64" | "figma", ... } }',
      });
    }

    let reference: Buffer;
    if (body.reference.kind === 'base64') {
      reference = Buffer.from(body.reference.data, 'base64');
    } else {
      if (!figma) {
        return reply.status(503).send({ error: 'figma token not configured' });
      }
      reference = await figma.getImage(body.reference.fileKey, body.reference.nodeId);
    }

    const actual = await engine.screenshot(body.deviceId);
    const result = compareImages(actual, reference);
    return {
      width: result.width,
      height: result.height,
      mismatchPixels: result.mismatchPixels,
      mismatchRatio: result.mismatchRatio,
      diffImageBase64: result.diffPng.toString('base64'),
    };
  });
}
