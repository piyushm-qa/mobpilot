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

/** Runs `adb <args>` and resolves with raw stdout bytes; rejects with AdbError. */
export type AdbRunner = (args: string[]) => Promise<Buffer>;

export const execAdbRunner: AdbRunner = (args) =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(
      sdkTool('adb'),
      args,
      { encoding: 'buffer', maxBuffer: MAX_BUFFER, timeout: 60_000 },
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
