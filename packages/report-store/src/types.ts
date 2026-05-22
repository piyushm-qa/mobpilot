import type { RunResult } from '@mobpilot/shared';

export type RunKind = 'dsl' | 'project-test';

/** A persisted test run. */
export interface RunRecord {
  id: string;          // uuid
  kind: RunKind;
  deviceId: string;
  result: RunResult;
  savedAt: string;     // ISO-8601
}

/** The list-view projection of a RunRecord (no per-step detail). */
export interface RunRecordSummary {
  id: string;
  kind: RunKind;
  deviceId: string;
  name: string;
  status: 'passed' | 'failed';
  savedAt: string;
  durationMs: number;
}
