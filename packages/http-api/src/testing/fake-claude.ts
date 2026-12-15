import { readFileSync } from 'node:fs';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';

/** One fake `claude` process: the test pushes stream-json lines into it. */
export interface FakeProc {
  /** Its opening brief. */
  prompt: string;
  /** The MOBPILOT_* environment its MCP server gets. */
  mcpEnv: Record<string, string>;
  /** Messages written to it after the brief. */
  sent: string[];
  push: (line: object) => void;
  end: () => void;
}

/** A fake Claude CLI for API tests: it starts, reports init, then streams whatever the test pushes, until killed. */
export function fakeClaude(): { runner: ProcessRunner; procs: FakeProc[] } {
  const procs: FakeProc[] = [];
  const runner: ProcessRunner = (_cmd, args, stdin) => {
    const queue: string[] = [];
    let wake: (() => void) | undefined;
    let ended = false;
    let exit!: (v: { code: number | null }) => void;
    const exited = new Promise<{ code: number | null }>((r) => { exit = r; });
    const cfg = args[args.indexOf('--mcp-config') + 1]!;
    const mcp = JSON.parse(readFileSync(cfg, 'utf8')) as { mcpServers: { mobpilot: { env: Record<string, string> } } };
    const proc: FakeProc = {
      prompt: (JSON.parse(stdin) as { message: { content: string } }).message.content,
      mcpEnv: mcp.mcpServers.mobpilot.env,
      sent: [],
      push: (line) => { queue.push(JSON.stringify(line)); wake?.(); },
      end: () => { ended = true; wake?.(); },
    };
    procs.push(proc);
    const n = procs.length;
    async function* lines(): AsyncGenerator<string> {
      yield JSON.stringify({ type: 'system', subtype: 'init', session_id: `claude-${n}` });
      for (;;) {
        while (queue.length) yield queue.shift()!;
        if (ended) { exit({ code: 0 }); return; }
        await new Promise<void>((r) => { wake = r; });
        wake = undefined;
      }
    }
    return { lines: lines(), send: (l) => proc.sent.push(l), endInput: () => {}, kill: () => proc.end(), exited };
  };
  return { runner, procs };
}

/** A turn's end, costing `totalCostUsd` so far. */
export const turnEnd = (totalCostUsd = 0.01) => ({ type: 'result', result: 'Done', total_cost_usd: totalCostUsd, usage: { input_tokens: 100, output_tokens: 20 } });
