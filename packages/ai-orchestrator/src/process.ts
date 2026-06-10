import { spawn } from 'node:child_process';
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
  // Windows spawn strategy (shell:false everywhere — never shell:true):
  //  • shell:true concatenates args into one cmd string, so a `|` in any arg
  //    (e.g. "severity (Critical|Major|Minor)") becomes a real pipe operator.
  //  • A bare command name ("claude") relies on the spawning process's PATH,
  //    which the Electron GUI process does NOT reliably inherit (the standalone
  //    installer puts claude.exe in ~/.local/bin, often missing from that PATH).
  // Fix: callers resolve claude to an ABSOLUTE path. A .exe is spawned directly
  // (no cmd.exe, no PATH, no shell parsing). Only .cmd/.bat need cmd.exe /c.
  const isWin = process.platform === 'win32';
  const needsCmdShell = isWin && /\.(cmd|bat)$/i.test(command);
  const [spawnCmd, spawnArgs] = needsCmdShell
    ? [process.env['COMSPEC'] ?? 'cmd.exe', ['/c', command, ...args]]
    : [command, args];

  // stdio: pipe stdin+stdout (we read/write them), inherit stderr (claude logs).
  const proc = spawn(spawnCmd, spawnArgs, {
    stdio: ['pipe', 'pipe', 'inherit'],
    shell: false,
  });
  // Suppress EPIPE / ERR_STREAM_DESTROYED when the child exits before we finish writing.
  proc.stdin.on('error', () => undefined);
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
