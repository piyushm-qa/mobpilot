import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunTestResult } from '@mobpilot/shared';
import { androidCapabilities, type AndroidTarget } from './caps';
import { materialize, safeRelative } from './files';
import { runNodeScript, type RuntimeEnv } from './runtime';
import type { AppiumServer } from './server';

export interface WdioRunInput {
  workDir: string;
  outDir: string;
  files: Record<string, string>;
  entry: string;
  target: AndroidTarget;
  testTimeoutMs?: number;
  totalTimeoutMs?: number;
  onOutput?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface WdioRunResult {
  status: 'passed' | 'failed' | 'error' | 'cancelled';
  tests: (RunTestResult & { screenshotFile?: string })[];
  error?: string;
  output: string;
  durationMs: number;
  /** Absolute paths of screenshots produced by the run. */
  screenshots: string[];
}

interface HarnessResults {
  status: 'passed' | 'failed' | 'error';
  error?: string;
  tests: { title: string; status: 'passed' | 'failed' | 'skipped'; durationMs: number; error?: string; screenshot?: string }[];
}

/** Executes a generated WebdriverIO spec against a device through the local Appium server. */
export async function runWdioScript(rt: RuntimeEnv, appium: AppiumServer, input: WdioRunInput): Promise<WdioRunResult> {
  const started = Date.now();
  safeRelative(input.entry);
  if (!(input.entry in input.files)) {
    return { status: 'error', tests: [], error: `entry ${input.entry} is not in the script files`, output: '', durationMs: 0, screenshots: [] };
  }
  input.onOutput?.('▶ starting Appium server…\n');
  let appiumUrl: string;
  try {
    appiumUrl = await appium.ensure();
  } catch (e) {
    return { status: 'error', tests: [], error: (e as Error).message, output: appium.logs(), durationMs: Date.now() - started, screenshots: [] };
  }

  await materialize(input.workDir, input.files);
  await materialize(input.outDir, {});
  const configPath = join(input.outDir, 'harness-config.json');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(configPath, JSON.stringify({
    workDir: input.workDir,
    entry: input.entry,
    outDir: input.outDir,
    appiumUrl,
    capabilities: androidCapabilities(input.target),
    testTimeoutMs: input.testTimeoutMs ?? 120_000,
  }));

  const { done } = runNodeScript(rt, join(rt.runtimeDir, 'harness', 'wdio-run.mjs'), [configPath], {
    cwd: input.workDir,
    timeoutMs: input.totalTimeoutMs ?? 15 * 60_000,
    onOutput: input.onOutput,
    signal: input.signal,
  });
  const proc = await done;
  const durationMs = Date.now() - started;

  let parsed: HarnessResults | undefined;
  try {
    parsed = JSON.parse(await readFile(join(input.outDir, 'results.json'), 'utf8')) as HarnessResults;
  } catch { /* harness died before writing results */ }

  const screenshots = (await readdir(input.outDir).catch(() => [] as string[]))
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => join(input.outDir, f));

  if (input.signal?.aborted) {
    return { status: 'cancelled', tests: parsed?.tests ?? [], output: proc.output, durationMs, screenshots };
  }
  if (!parsed) {
    const why = proc.timedOut ? `Run timed out after ${Math.round((input.totalTimeoutMs ?? 900_000) / 1000)} s` : `Runner exited with code ${proc.code}`;
    return { status: 'error', tests: [], error: why, output: proc.output, durationMs, screenshots };
  }
  return {
    status: parsed.status,
    error: parsed.error,
    tests: parsed.tests.map((t) => ({
      title: t.title, status: t.status, durationMs: t.durationMs, error: t.error,
      screenshotFile: t.screenshot ? join(input.outDir, t.screenshot) : undefined,
    })),
    output: proc.output,
    durationMs,
    screenshots,
  };
}
