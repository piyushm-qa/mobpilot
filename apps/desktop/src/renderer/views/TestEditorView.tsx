import { useState } from 'react';
import Editor from '@monaco-editor/react';
import { api } from '../api';
import { useDevicesStore } from '../store/devices';
import { Page, Card, Button, Badge } from '../ui';
import type { RunResult } from '@mobpilot/shared';

const DEMO_SCRIPT = JSON.stringify(
  { version: 1, name: 'demo', steps: [{ action: 'delay', ms: 100 }] },
  null,
  2,
);

export function TestEditorView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const [content, setContent] = useState(DEMO_SCRIPT);
  const [selectedDevice, setSelectedDevice] = useState('');
  const [parseError, setParseError] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState('');

  const deviceId = selectedDevice || connectedDevices[0]?.id || '';

  const handleRun = async () => {
    setParseError('');
    setRunError('');
    setResult(null);

    let script;
    try {
      script = JSON.parse(content);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : 'Invalid JSON');
      return;
    }

    if (!deviceId) {
      setRunError('No device connected. Connect a device in the Devices view.');
      return;
    }

    setRunning(true);
    try {
      const res = await api.executeDsl(deviceId, script);
      setResult(res);
    } catch (e) {
      setRunError(e instanceof Error ? e.message : 'Failed to execute script');
    } finally {
      setRunning(false);
    }
  };

  return (
    <Page
      title="Test Editor"
      actions={
        <div className="flex items-center gap-3">
          {connectedDevices.length > 0 ? (
            <select
              value={deviceId}
              onChange={(e) => setSelectedDevice(e.target.value)}
              className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-200"
            >
              {connectedDevices.map((d) => (
                <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
              ))}
            </select>
          ) : (
            <span className="text-sm text-slate-500">No device</span>
          )}
          <Button
            onClick={() => void handleRun()}
            disabled={running}
            variant="primary"
            size="md"
          >
            {running ? 'Running…' : 'Run'}
          </Button>
        </div>
      }
    >
      <div className="flex h-full gap-6">
        <div className="flex-1 flex flex-col gap-4">
          <Card title=".mob Script (JSON)">
            <div className="h-64 overflow-hidden rounded border border-slate-700">
              <Editor
                height="256px"
                defaultLanguage="json"
                value={content}
                onChange={(val) => setContent(val ?? '')}
                theme="vs-dark"
                options={{ minimap: { enabled: false }, fontSize: 13, lineNumbers: 'on' }}
              />
            </div>
            {parseError && (
              <p className="mt-2 text-xs text-red-400">Parse error: {parseError}</p>
            )}
          </Card>
          {runError && (
            <p className="rounded bg-red-900/40 px-3 py-2 text-sm text-red-300">{runError}</p>
          )}
        </div>

        <div className="w-96 shrink-0">
          <Card title="Result">
            {result === null && !running && (
              <p className="text-sm text-slate-500">Run a script to see results here.</p>
            )}
            {running && <p className="text-sm text-slate-400">Executing…</p>}
            {result !== null && (
              <div>
                <div className="mb-3 flex items-center gap-3">
                  <span className="font-mono text-sm text-slate-200">{result.name}</span>
                  <Badge status={result.status} />
                  <span className="text-xs text-slate-500">{result.durationMs}ms</span>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400">
                      <th className="pb-1 pr-2">#</th>
                      <th className="pb-1 pr-2">Action</th>
                      <th className="pb-1 pr-2">Status</th>
                      <th className="pb-1">ms</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.steps.map((step, i) => (
                      <tr key={i} className="border-t border-slate-700">
                        <td className="py-1 pr-2 text-slate-500">{i + 1}</td>
                        <td className="py-1 pr-2 font-mono text-slate-300">{step.action}</td>
                        <td className="py-1 pr-2"><Badge status={step.status} /></td>
                        <td className="py-1 text-slate-400">{step.durationMs}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </Page>
  );
}
