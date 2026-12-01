import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { maxBase64Length } from '../security/uploads';
import { MAX_RECORDING_BYTES, checkWav, type Transcriber } from '../services/speech';
import { HttpError, parse } from '../util';

/** Voice input: the whole recording (a WAV) in, the exact text out. Whisper (Groq or this computer) does the work. */
export function registerSpeechRoutes(app: FastifyInstance, transcribe: Transcriber): void {
  app.post('/api/v1/speech/transcribe', async (req) => {
    const { base64 } = parse(z.object({ base64: z.string().min(1).max(maxBase64Length(MAX_RECORDING_BYTES)) }), req.body);
    const wav = Buffer.from(base64, 'base64');
    const problem = checkWav(wav);
    if (problem) throw new HttpError(400, problem);
    return { text: await transcribe(wav) };
  });
}
