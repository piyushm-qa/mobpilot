import { useEffect, useState } from 'react';
import { api } from '../api';
import { useRunsStore } from '../store/runs';
import { Page, Card, Badge } from '../ui';
import type { RunRecord } from '@mobpilot/report-store';

export function ResultsView(): JSX.Element {
  const { selectedRunId } = useRunsStore();
  const [record, setRecord] = useState<RunRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!selectedRunId) { setRecord(null); return; }
    setLoading(true);
    setError('');
    api.getRun(selectedRunId)
      .then(setRecord)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load run'))
      .finally(() => setLoading(false));
  }, [selectedRunId]);

  if (!selectedRunId) {
    return (
      <Page title="Results">
        <div className="flex h-full items-center justify-center text-slate-400">
          Select a run from Suites &amp; Runs to view details.
        </div>
      </Page>
    );
  }

  if (loading) {
    return <Page title="Results"><p className="text-slate-400">Loading…</p></Page>;
  }

  if (error) {
    return (
      <Page title="Results">
        <p className="text-red-400">{error}</p>
      </Page>
    );
  }

  if (!record) return <Page title="Results"><p className="text-slate-400">No data.</p></Page>;

  const { result } = record;

  return (
    <Page title="Results">
      <div className="space-y-6 max-w-4xl">
        <Card>
          <div className="flex flex-wrap gap-4 text-sm">
            <div>
              <span className="text-slate-400">Name</span>
              <div className="font-mono text-slate-100">{result.name}</div>
            </div>
            <div>
              <span className="text-slate-400">Status</span>
              <div className="mt-0.5"><Badge status={result.status} /></div>
            </div>
            <div>
              <span className="text-slate-400">Device</span>
              <div className="font-mono text-slate-100">{record.deviceId}</div>
            </div>
            <div>
              <span className="text-slate-400">Saved</span>
              <div className="text-slate-100">{record.savedAt}</div>
            </div>
            <div>
              <span className="text-slate-400">Duration</span>
              <div className="text-slate-100">{result.durationMs}ms</div>
            </div>
            <div>
              <span className="text-slate-400">Kind</span>
              <div className="text-slate-100">{record.kind}</div>
            </div>
          </div>
        </Card>

        <Card title="Steps">
          {result.steps.length === 0 ? (
            <p className="text-sm text-slate-500">No steps recorded.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-700">
                  <th className="pb-2 pr-4">#</th>
                  <th className="pb-2 pr-4">Action</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2 pr-4">ms</th>
                  <th className="pb-2">Error</th>
                </tr>
              </thead>
              <tbody>
                {result.steps.map((step, i) => (
                  <tr key={i} className="border-t border-slate-800">
                    <td className="py-1.5 pr-4 text-slate-500">{i + 1}</td>
                    <td className="py-1.5 pr-4 font-mono text-slate-300">{step.action}</td>
                    <td className="py-1.5 pr-4"><Badge status={step.status} /></td>
                    <td className="py-1.5 pr-4 text-slate-400">{step.durationMs}</td>
                    <td className="py-1.5 text-red-400 text-xs">{step.error ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="HTML Report">
          <iframe
            src={api.reportUrl(record.id)}
            className="w-full rounded border border-slate-700 bg-white"
            style={{ height: 400 }}
            title="Run HTML report"
          />
        </Card>
      </div>
    </Page>
  );
}
