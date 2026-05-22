import type {
  KeyCode, MobScript, Point, Predicate, RunResult, Step, StepResult, UiNode,
} from '@mobpilot/shared';
import { mobScriptSchema } from '@mobpilot/shared';
import { delay } from '../util';
import { findNodes, center } from './predicate';
import { substituteParams } from './substitute';

/** The subset of DeviceEngine that the DslEngine drives. */
export interface DeviceController {
  launchApp(id: string, pkg: string): Promise<void>;
  killApp(id: string, pkg: string): Promise<void>;
  tap(id: string, x: number, y: number): Promise<void>;
  swipe(id: string, from: Point, to: Point, durationMs?: number): Promise<void>;
  inputText(id: string, text: string): Promise<void>;
  pressKey(id: string, key: KeyCode): Promise<void>;
  uiTree(id: string): Promise<UiNode>;
}

export class DslEngine {
  constructor(private readonly engine: DeviceController) {}

  /** Validates, substitutes params, and runs the script; returns a RunResult. */
  async execute(deviceId: string, raw: unknown): Promise<RunResult> {
    const parsed = mobScriptSchema.safeParse(raw);
    if (!parsed.success) {
      // Named so the HTTP layer can map it to 400 without importing zod.
      const error = new Error(`invalid .mob script: ${parsed.error.message}`);
      error.name = 'DslValidationError';
      throw error;
    }
    const script: MobScript = substituteParams(parsed.data);
    const t0 = Date.now();
    const startedAt = new Date(t0).toISOString();
    const steps: StepResult[] = [];
    for (const step of script.steps) {
      const result = await this.runStep(deviceId, step);
      steps.push(result);
      // A 'failed' status only occurs for the abort/retry strategies (skip
      // yields 'skipped'); a genuine failure stops the run.
      if (result.status === 'failed') break;
    }
    const status = steps.some((s) => s.status === 'failed') ? 'failed' : 'passed';
    return { name: script.name, status, steps, startedAt, durationMs: Date.now() - t0 };
  }

  /** Runs one step, applying its failure strategy; never throws. */
  private async runStep(deviceId: string, step: Step): Promise<StepResult> {
    const fs = step.onFailure ?? { strategy: 'abort' as const };
    const maxAttempts = fs.strategy === 'retry' ? fs.max : 1;
    const t0 = Date.now();
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        await this.dispatch(deviceId, step);
        return { action: step.action, status: 'passed', durationMs: Date.now() - t0 };
      } catch (err) {
        lastError = err;
        if (fs.strategy === 'retry' && attempt < maxAttempts - 1) {
          await delay(fs.backoffMs * 2 ** attempt);
        }
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    return {
      action: step.action,
      status: fs.strategy === 'skip' ? 'skipped' : 'failed',
      durationMs: Date.now() - t0,
      error: message,
    };
  }

  /** Polls the UI tree until the predicate matches or the timeout elapses. */
  private async waitFor(
    deviceId: string,
    predicate: Predicate,
    timeoutMs: number,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const pollMs = 250;
    for (;;) {
      const matches = findNodes(await this.engine.uiTree(deviceId), predicate);
      if (matches.length > 0) return;
      if (Date.now() >= deadline) {
        throw new Error(`wait_for timed out after ${timeoutMs}ms`);
      }
      await delay(pollMs);
    }
  }

  /** Returns the first node matching the predicate, or throws. */
  private async resolveOne(deviceId: string, predicate: Predicate): Promise<UiNode> {
    const matches = findNodes(await this.engine.uiTree(deviceId), predicate);
    const node = matches[0];
    if (!node) throw new Error(`no node matched predicate ${JSON.stringify(predicate)}`);
    return node;
  }

  /** Executes a single step's action; throws on failure. */
  private async dispatch(deviceId: string, step: Step): Promise<void> {
    switch (step.action) {
      case 'open_app':
        return this.engine.launchApp(deviceId, step.package);
      case 'kill_app':
        return this.engine.killApp(deviceId, step.package);
      case 'press_key':
        return this.engine.pressKey(deviceId, step.key);
      case 'swipe':
        return this.engine.swipe(deviceId, step.from, step.to, step.durationMs);
      case 'delay':
        return delay(step.ms);
      case 'tap': {
        if (step.x !== undefined && step.y !== undefined) {
          return this.engine.tap(deviceId, step.x, step.y);
        }
        if (!step.predicate) {
          throw new Error('tap requires a predicate or x/y coordinates');
        }
        const node = await this.resolveOne(deviceId, step.predicate);
        const point = center(node.bounds);
        return this.engine.tap(deviceId, point.x, point.y);
      }
      case 'type': {
        if (step.predicate) {
          const node = await this.resolveOne(deviceId, step.predicate);
          const point = center(node.bounds);
          await this.engine.tap(deviceId, point.x, point.y);
        }
        return this.engine.inputText(deviceId, step.text);
      }
      case 'wait_for':
        return this.waitFor(deviceId, step.predicate, step.timeoutMs ?? 5000);
      case 'assert_exists': {
        const matches = findNodes(await this.engine.uiTree(deviceId), step.predicate);
        if (matches.length === 0) {
          throw new Error(`assert_exists: no node matched ${JSON.stringify(step.predicate)}`);
        }
        return;
      }
      case 'assert_count': {
        const matches = findNodes(await this.engine.uiTree(deviceId), step.predicate);
        if (matches.length !== step.count) {
          throw new Error(`assert_count: expected ${step.count}, found ${matches.length}`);
        }
        return;
      }
      case 'assert_text': {
        const node = await this.resolveOne(deviceId, step.predicate);
        if (node.text !== step.equals) {
          throw new Error(`assert_text: expected "${step.equals}", got "${node.text}"`);
        }
        return;
      }
      default:
        throw new Error(
          `DSL action not implemented: ${(step as { action: string }).action}`,
        );
    }
  }
}
