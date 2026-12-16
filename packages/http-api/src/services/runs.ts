import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { isRunnerError, projectWebTabs, type BlockedReason, type PassCaseStatus, type Project, type Run, type RunTestResult, type Script, type WebTab } from '@mobpilot/shared';
import { runWdioScript, type AppiumServer, type RuntimeEnv } from '@mobpilot/appium-runner';
import { runPlaywrightTest } from '@mobpilot/web-runner';
import { newId, now, type Store } from '@mobpilot/store';
import type { EventBus } from '@mobpilot/webhooks';
import { Hub } from './hub';
import { isUdid } from '@mobpilot/core-engine';

/** Why an Appium script can't run on an iPhone from MobPilot yet, and what to do instead. */
export const IPHONE_SCRIPTS = 'Appium scripts run on Android devices only for now: on an iPhone, Appium needs a Mac. '
  + 'Export the script with iOS settings to run it on a Mac or a device cloud, or start a regression pass: the agent runs the test cases on the iPhone.';

export type RunStreamEvent =
  | { kind: 'output'; text: string }
  | { kind: 'done'; run: Run };

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.zip': 'application/zip', '.webm': 'video/webm' };
const TC_CODE = /\bTC_[A-Z0-9]+_\d{2,4}\b/;

/** The portal a web script tests: its own, else the project's first URL. */
export function scriptPortal(project: Project, script: Pick<Script, 'portal'>): WebTab | undefined {
  const tabs = projectWebTabs(project);
  return tabs.find((t) => t.key === script.portal) ?? tabs[0];
}

/** Every portal's address for scripts that check across portals: WEB_APP_URL, ADMIN_PANEL_URL… */
export function portalUrlEnv(project: Project): Record<string, string> {
  return Object.fromEntries(projectWebTabs(project).map((t) => [`${t.key.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_URL`, t.url]));
}

/** Queues and executes script runs, persisting results + artefacts. One run per device/project at a time. */
export class RunManager {
  readonly hub = new Hub<RunStreamEvent>();
  private readonly busy = new Map<string, string>();
  private readonly aborts = new Map<string, AbortController>();
  private readonly finished = new Map<string, Promise<Run>>();
  /** Called with the case results of a finished run, before the run counts as finished (see `wait`). */
  onCaseResults?: (run: Run, results: { code: string; status: PassCaseStatus; blockedReason?: BlockedReason; actual: string }[]) => Promise<void>;

  constructor(
    private readonly store: Store,
    private readonly rt: RuntimeEnv,
    private readonly appium: AppiumServer,
    private readonly bus: EventBus,
    /** Toggles Android "Show taps" so script taps are visible on the mirror. */
    private readonly showTouches?: (deviceId: string, on: boolean) => Promise<boolean>,
  ) {}

  /** Starts a run and returns immediately with the `running` record. */
  async start(projectId: string, scriptId: string, opts: { deviceId?: string; sessionId?: string } = {}): Promise<Run> {
    const project = await this.store.getProject(projectId);
    const script = await this.store.scripts.get(projectId, scriptId);
    if (script.framework === 'appium-wdio' && !opts.deviceId) {
      throw Object.assign(new Error('Select an Android device before running an Appium script.'), { name: 'BadRequestError' });
    }
    if (script.framework === 'appium-wdio' && isUdid(opts.deviceId!)) {
      throw Object.assign(new Error(IPHONE_SCRIPTS), { name: 'BadRequestError' });
    }
    // Web scripts run in their own browser: one at a time per portal, so two agents' portals run side by side.
    const portal = scriptPortal(project, script);
    const lane = script.framework === 'appium-wdio' ? `device:${opts.deviceId}` : `web:${projectId}${portal ? `:${portal.key}` : ''}`;
    const holder = this.busy.get(lane);
    if (holder) {
      throw Object.assign(new Error(`Another run (${holder}) is already using ${lane.replace(':', ' ')}. Wait for it or cancel it.`), { name: 'ConflictError' });
    }
    const run: Run = {
      id: newId('run'), projectId, scriptId, scriptName: script.name, scriptVersion: script.version,
      framework: script.framework, status: 'running', deviceId: opts.deviceId, startedAt: now(),
      tests: [], artifacts: [], output: '', ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
    };
    await this.store.runs.put(run);
    this.busy.set(lane, run.id);
    const ac = new AbortController();
    this.aborts.set(run.id, ac);
    this.bus.publish({ type: 'run.started', timestamp: now(), projectId, runId: run.id, script: script.name });
    const p = this.execute(run, script, project.appPackage, project.appActivity, portal?.url ?? project.startUrl, ac.signal, portalUrlEnv(project))
      .finally(() => { this.busy.delete(lane); this.aborts.delete(run.id); });
    this.finished.set(run.id, p);
    void p.finally(() => setTimeout(() => this.finished.delete(run.id), 60_000));
    return run;
  }

  /** Resolves with the final run (used by run_script so the agent sees results). */
  async wait(projectId: string, runId: string): Promise<Run> {
    return this.finished.get(runId) ?? this.store.runs.get(projectId, runId);
  }

  cancel(runId: string): boolean {
    const ac = this.aborts.get(runId);
    ac?.abort();
    return Boolean(ac);
  }

  /** Scripts running now. */
  get runningCount(): number {
    return this.aborts.size;
  }

  /** Cancels every running script (MobPilot signs out). Each run is saved as cancelled. */
  cancelAll(): void {
    for (const ac of this.aborts.values()) ac.abort();
  }

  private async execute(run: Run, script: Script, appPackage: string | undefined, appActivity: string | undefined,
    startUrl: string | undefined, signal: AbortSignal, env: Record<string, string> = {}): Promise<Run> {
    const work = this.store.workDir(run.projectId, run.id);
    const onOutput = (text: string): void => this.hub.publish(run.id, { kind: 'output', text });
    let final: Run;
    const touchesWereOn = run.deviceId && this.showTouches ? await this.showTouches(run.deviceId, true).catch(() => true) : true;
    try {
      const result = script.framework === 'appium-wdio'
        ? await runWdioScript(this.rt, this.appium, {
          workDir: join(work, 'src'), outDir: join(work, 'out'), files: script.files, entry: script.entry,
          target: { deviceId: run.deviceId!, appPackage, appActivity }, onOutput, signal,
        })
        : await runPlaywrightTest(this.rt, { workDir: work, files: script.files, entry: script.entry, baseURL: startUrl, env, onOutput, signal });

      const artifacts: string[] = [];
      const tests: RunTestResult[] = [];
      const imported = new Map<string, string>();
      const importFile = async (path: string | undefined, kind: 'screenshot' | 'trace' | 'video', label: string): Promise<string | undefined> => {
        if (!path) return undefined;
        if (imported.has(path)) return imported.get(path);
        try { await stat(path); } catch { return undefined; }
        const a = await this.store.importArtifact(run.projectId, kind, path, MIME[extname(path)] ?? 'application/octet-stream', label);
        imported.set(path, a.id);
        artifacts.push(a.id);
        return a.id;
      };
      for (const t of result.tests) {
        const ext = t as typeof t & { screenshotFile?: string; traceFile?: string; videoFile?: string };
        const screenshot = await importFile(ext.screenshotFile, 'screenshot', t.title);
        await importFile(ext.traceFile, 'trace', `Trace · ${t.title}`);
        await importFile(ext.videoFile, 'video', `Video · ${t.title}`);
        tests.push({ title: t.title, status: t.status, durationMs: t.durationMs, error: t.error, screenshot });
      }
      final = {
        ...run, status: result.status, tests, artifacts, finishedAt: now(), durationMs: result.durationMs,
        output: result.output.slice(-30_000), error: result.error,
      };
    } catch (e) {
      final = { ...run, status: 'error', finishedAt: now(), error: (e as Error).message };
    } finally {
      if (!touchesWereOn && run.deviceId) await this.showTouches?.(run.deviceId, false).catch(() => undefined);
    }
    await this.store.runs.put(final);
    if (final.status === 'passed' || final.status === 'failed') {
      final.flaky = await this.store.markFlaky(run.projectId, run.scriptId, run.scriptVersion) || undefined;
      await this.syncTestCases(final);
    }
    this.hub.publish(run.id, { kind: 'done', run: final });
    this.bus.publish({
      type: 'run.finished', timestamp: now(), projectId: run.projectId, runId: run.id, script: run.scriptName,
      status: final.status, passed: final.tests.filter((t) => t.status === 'passed').length, total: final.tests.length,
    });
    return final;
  }

  /** Marks test cases passed/failed from test titles that start with their code. */
  private async syncTestCases(run: Run): Promise<void> {
    const cases = await this.store.testCases.list(run.projectId);
    const results: { code: string; status: PassCaseStatus; blockedReason?: BlockedReason; actual: string }[] = [];
    for (const t of run.tests) {
      const code = TC_CODE.exec(t.title)?.[0];
      const tc = code && cases.find((c) => c.code === code);
      if (!tc || t.status === 'skipped') continue;
      // A failure caused by the environment says nothing about the app: blocked, not failed.
      const blocked = t.status === 'failed' && isRunnerError(t.error);
      const status = t.status === 'passed' ? 'passed' : blocked ? 'blocked' : 'failed';
      const actual = t.status === 'passed' ? `Passed in run ${run.id}` : `${blocked ? 'Blocked by environment: ' : ''}${t.error ?? 'Failed'}`.slice(0, 1000);
      await this.store.testCases.update(run.projectId, tc.id, ({ blockedReason: _was, ...c }) => ({ ...c, status, actual, ...(blocked ? { blockedReason: 'environment' as const } : {}) }));
      results.push({ code: tc.code, status, ...(blocked ? { blockedReason: 'environment' as const } : {}), actual });
    }
    if (results.length && this.onCaseResults) await this.onCaseResults(run, results).catch((e) => console.warn(`[mobpilot] could not record run ${run.id} in its pass: ${(e as Error).message}`));
    this.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: run.projectId });
  }
}
