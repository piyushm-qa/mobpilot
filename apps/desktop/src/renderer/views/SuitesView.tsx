import { useEffect, useState } from 'react';
import { api } from '../api';
import { useRunsStore } from '../store/runs';
import { useDevicesStore } from '../store/devices';
import { Page, Card, Button, Badge } from '../ui';
import type { RunResult } from '@mobpilot/shared';

type TestRunState = { status: 'idle' } | { status: 'running' } | { status: 'done'; result: RunResult };

export function SuitesView({ onViewResults }: { onViewResults?: () => void }): JSX.Element {
  const { runs, projects, loading, refresh, selectRun } = useRunsStore();
  const { devices } = useDevicesStore();
  const [testStates, setTestStates] = useState<Record<string, TestRunState>>({});

  useEffect(() => { void refresh(); }, [refresh]);

  const connectedDevice = devices.find((d) => d.state === 'device');

  const handleRun = async (projectId: string, testName: string) => {
    const key = `${projectId}/${testName}`;
    if (!connectedDevice) return;
    setTestStates((prev) => ({ ...prev, [key]: { status: 'running' } }));
    try {
      const result = await api.runTest(projectId, testName, connectedDevice.id);
      setTestStates((prev) => ({ ...prev, [key]: { status: 'done', result } }));
      await refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown error';
      setTestStates((prev) => ({
        ...prev,
        [key]: { status: 'done', result: { name: testName, status: 'failed', steps: [], startedAt: '', durationMs: 0, error: msg } as RunResult },
      }));
    }
  };

  const handleSelectRun = (id: string) => {
    selectRun(id);
    onViewResults?.();
  };

  return (
    <Page
      title="Suites & Runs"
      actions={
        <Button onClick={() => void refresh()} variant="secondary" size="sm">
          {loading ? 'Loading…' : 'Refresh'}
        </Button>
      }
    >
      <div className="flex gap-6 h-full">
        {/* Left: Projects */}
        <div className="flex-1 min-w-0">
          <Card title="Projects">
            {projects.length === 0 && !loading && (
              <p className="text-sm text-slate-400">No projects found.</p>
            )}
            {!connectedDevice && (
              <p className="mb-3 rounded bg-yellow-900/40 px-3 py-1.5 text-xs text-yellow-300">
                No device connected — connect a device to run tests.
              </p>
            )}
            <div className="space-y-4">
              {projects.map((project) => (
                <div key={project.id}>
                  <div className="mb-2 text-sm font-semibold text-slate-200">{project.name}</div>
                  {project.tests.length === 0 ? (
                    <p className="text-xs text-slate-500">No tests.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {project.tests.map((test) => {
                        const key = `${project.id}/${test}`;
                        const state = testStates[key] ?? { status: 'idle' };
                        return (
                          <li key={test} className="flex items-center justify-between rounded border border-slate-700 bg-slate-900 px-3 py-2">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-mono text-slate-300">{test}</span>
                              {state.status === 'done' && <Badge status={state.result.status} />}
                            </div>
                            <Button
                              onClick={() => void handleRun(project.id, test)}
                              disabled={!connectedDevice || state.status === 'running'}
                              variant="primary"
                              size="sm"
                            >
                              {state.status === 'running' ? 'Running…' : 'Run'}
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Right: Recent Runs */}
        <div className="w-96 shrink-0">
          <Card title="Recent Runs">
            {runs.length === 0 && !loading && (
              <p className="text-sm text-slate-400">No runs recorded yet.</p>
            )}
            <ul className="space-y-2">
              {runs.map((run) => (
                <li
                  key={run.id}
                  className="cursor-pointer rounded border border-slate-700 bg-slate-900 px-3 py-2 hover:border-slate-500"
                  onClick={() => handleSelectRun(run.id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-mono text-slate-200">{run.name}</span>
                    <Badge status={run.status} />
                  </div>
                  <div className="mt-1 flex gap-2 text-xs text-slate-500">
                    <span>{run.kind}</span>
                    <span>·</span>
                    <span>{run.deviceId}</span>
                    <span>·</span>
                    <span>{run.durationMs}ms</span>
                  </div>
                  <div className="text-xs text-slate-600">{run.savedAt}</div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </Page>
  );
}
