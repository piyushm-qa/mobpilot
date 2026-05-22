import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * Runs a command, writes `stdin` to it, and yields its stdout line by line.
 * When the consumer stops iterating, the `finally` block kills the process.
 */
export type ProcessRunner = (
  command: string,
  args: string[],
  stdin: string,
) => AsyncIterable<string>;

export async function* spawnClaude(
  command: string,
  args: string[],
  stdin: string,
): AsyncGenerator<string> {
  const proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  proc.stdin.write(stdin);
  proc.stdin.end();
  const rl = createInterface({ input: proc.stdout });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    proc.kill();
  }
}
