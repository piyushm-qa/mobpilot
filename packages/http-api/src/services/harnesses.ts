import { mkdir } from 'node:fs/promises';
import { checkCodex, type AgentConfig, type CodexCheck, type ProcessRunner } from '@mobpilot/ai-orchestrator';
import type { AgentHarnesses, HarnessInfo } from '@mobpilot/shared';

/** How long an answer is kept: a check starts the program, which takes a few seconds. */
const KEEP_MS = 60_000;

interface Kept<T> { at: number; bin: string; answer: Promise<T> }

export interface HarnessServiceOptions {
  /** The agents' programs and workspace; undefined when agents are not configured. */
  config: () => Promise<AgentConfig | undefined>;
  /** Claude Code's status (the doctor's `claudeStatus`). */
  claudeStatus: (bin: string) => Promise<HarnessInfo>;
  /** Codex's status; tests pass a fake. */
  codexStatus?: (bin: string, cwd: string) => Promise<CodexCheck>;
  /** Codex as the agents' first signed-in account sees it (the account service); takes the place of `codexStatus`. */
  codexCheck?: (fresh: boolean) => Promise<CodexCheck>;
  /**
   * Whether one of the Claude Code accounts added in MobPilot is signed in (the account service). Undefined while
   * this PC's sign-in is the only account: `claudeStatus` says it then, as before accounts.
   */
  claudeCheck?: (fresh: boolean) => Promise<{ ready: boolean; detail: string } | undefined>;
  runner?: ProcessRunner;
  now?: () => number;
}

/**
 * Whether Claude Code and Codex can run agents on this PC, and the models the signed-in Codex account can use
 * (Settings → Agent). Answers are kept for a minute, and a check already under way is shared.
 */
export class HarnessService {
  private claude?: Kept<HarnessInfo>;
  private codex?: Kept<CodexCheck>;
  private readonly now: () => number;

  constructor(private readonly opts: HarnessServiceOptions) {
    this.now = opts.now ?? Date.now;
  }

  /** Both programs. `fresh`: ask again now ("Check again", or after the user changed a path). */
  async status(fresh = false): Promise<AgentHarnesses> {
    const config = await this.opts.config();
    if (!config) {
      const off = { ready: false, detail: 'Agents are not set up in this copy of MobPilot.' };
      return { claude: off, codex: { ...off, models: [] } };
    }
    const [claude, check] = await Promise.all([this.claudeOf(config, fresh), this.codexOf(config, fresh)]);
    const bin = config.codexBin ?? 'codex';
    // Who is signed in and their usage are for the accounts list only (Settings → Agent), never with the models.
    const { account: _a, usage: _u, signedIn: _s, ...codex } = check;
    return { claude, codex: { ...codex, path: bin } };
  }

  /** Forgets what is kept: the next question asks the programs again (a path changed in Settings). */
  forget(): void {
    this.claude = undefined;
    this.codex = undefined;
  }

  private claudeOf(config: AgentConfig, fresh: boolean): Promise<HarnessInfo> {
    const bin = config.claudeBin;
    if (fresh || !this.claude || this.claude.bin !== bin || this.now() - this.claude.at > KEEP_MS) {
      const ask = async (): Promise<HarnessInfo> => {
        const info = await this.opts.claudeStatus(bin);
        // Installed, with accounts added in MobPilot: ready when one of them is signed in.
        const accounts = info.version ? await this.opts.claudeCheck?.(fresh) : undefined;
        return accounts ? { ...info, ...accounts } : info;
      };
      this.claude = { at: this.now(), bin, answer: ask().catch((e: unknown) => ({ ready: false, detail: (e as Error).message, path: bin })) };
    }
    return this.claude.answer;
  }

  private codexOf(config: AgentConfig, fresh: boolean): Promise<CodexCheck> {
    const bin = config.codexBin ?? 'codex';
    if (fresh || !this.codex || this.codex.bin !== bin || this.now() - this.codex.at > KEEP_MS) {
      const ask = async (): Promise<CodexCheck> => {
        if (this.opts.codexCheck) return this.opts.codexCheck(fresh);
        // Codex starts in the agents' folder, as their sessions do.
        await mkdir(config.workspaceDir, { recursive: true });
        return this.opts.codexStatus
          ? this.opts.codexStatus(bin, config.workspaceDir)
          : checkCodex(bin, { cwd: config.workspaceDir, runner: this.opts.runner });
      };
      this.codex = { at: this.now(), bin, answer: ask().catch((e: unknown) => ({ ready: false, detail: (e as Error).message, models: [] })) };
    }
    return this.codex.answer;
  }
}
