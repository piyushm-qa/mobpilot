import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Interactive session — stdout lines yielded, stdin can be written to mid-stream. */
export interface SpawnHandle {
  lines: AsyncGenerator<string>;
  /** Append a JSON line to the child's stdin. Used to send follow-up user messages. */
  send: (line: string) => void;
  /** End the input stream (no more messages will be sent). */
  endInput: () => void;
  kill: () => void;
}

export type ProcessRunner = (
  command: string,
  args: string[],
  initialStdin: string,
) => SpawnHandle;

export function spawnClaude(
  command: string,
  args: string[],
  initialStdin: string,
): SpawnHandle {
  const proc: ChildProcessWithoutNullStreams = spawn(command, args, {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  proc.stdin.write(initialStdin);
  // NOTE: do NOT end stdin here — we want to keep it open for follow-up messages.

  const rl = createInterface({ input: proc.stdout });

  async function* iter(): AsyncGenerator<string> {
    try {
      for await (const line of rl) yield line;
    } finally {
      rl.close();
      if (!proc.killed) proc.kill();
    }
  }

  return {
    lines: iter(),
    send: (line: string): void => {
      if (proc.stdin.writable) proc.stdin.write(line);
    },
    endInput: (): void => {
      if (proc.stdin.writable) proc.stdin.end();
    },
    kill: (): void => {
      if (!proc.killed) proc.kill();
    },
  };
}
