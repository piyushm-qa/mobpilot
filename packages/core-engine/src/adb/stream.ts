import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { sdkTool } from '../sdk';

/** Streams stdout lines from a long-running `adb` invocation. */
export type LineStreamer = (args: string[]) => AsyncIterable<string>;

/**
 * Spawns `adb <args>` and yields its stdout line by line. When the consumer
 * stops iterating (break / return), the `finally` block kills the process.
 */
export async function* spawnLines(args: string[]): AsyncGenerator<string> {
  const proc = spawn(sdkTool('adb'), args);
  proc.on('error', () => { /* surfaced as an ended stream */ });
  const rl = createInterface({ input: proc.stdout });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    proc.kill();
  }
}
