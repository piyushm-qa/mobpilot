import { execFile } from 'node:child_process';
import { sdkTool } from '../sdk';

const MAX_BUFFER = 64 * 1024 * 1024;

export class AdbError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly code: number | string | null,
  ) {
    super(message);
    this.name = 'AdbError';
  }
}

export interface AdbRunOptions {
  /** How long the command may take; a minute unless it copies something big. */
  timeoutMs?: number;
}

/** Runs `adb <args>` and resolves with raw stdout bytes; rejects with AdbError. */
export type AdbRunner = (args: string[], opts?: AdbRunOptions) => Promise<Buffer>;

export const execAdbRunner: AdbRunner = (args, opts) =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(
      sdkTool('adb'),
      args,
      { encoding: 'buffer', maxBuffer: MAX_BUFFER, timeout: opts?.timeoutMs ?? 60_000 },
      (err, stdout, stderr) => {
        if (err) {
          const code = err.code ?? null;
          const stderrText = stderr.toString('utf8').trim();
          const detail = stderrText.length > 0 ? stderrText : err.message;
          reject(new AdbError(detail, args, code));
          return;
        }
        resolve(stdout);
      },
    );
  });
