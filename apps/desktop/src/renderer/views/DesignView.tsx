import { useState } from 'react';
import { api } from '../api';
import type { VisualDiffResult } from '../api';
import { useDevicesStore } from '../store/devices';
import { Page, Card, Button, Badge } from '../ui';

type DiffState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; result: VisualDiffResult }
  | { status: 'unconfigured' }
  | { status: 'error'; message: string };

export function DesignView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const [deviceId, setDeviceId] = useState('');
  const [fileKey, setFileKey] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [diffState, setDiffState] = useState<DiffState>({ status: 'idle' });

  const activeDeviceId = deviceId || connectedDevices[0]?.id || '';

  const handleRunDiff = async () => {
    if (!activeDeviceId) {
      setDiffState({ status: 'error', message: 'Select a device first.' });
      return;
    }
    if (!fileKey.trim() || !nodeId.trim()) {
      setDiffState({ status: 'error', message: 'Figma file key and node ID are required.' });
      return;
    }

    setDiffState({ status: 'running' });

    try {
      const result = await api.visualDiff({
        deviceId: activeDeviceId,
        reference: { kind: 'figma', fileKey: fileKey.trim(), nodeId: nodeId.trim() },
      });
      setDiffState({ status: 'done', result });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      // 503 = Figma token not configured
      if (msg.includes('503') || msg.toLowerCase().includes('figma')) {
        setDiffState({ status: 'unconfigured' });
      } else {
        setDiffState({ status: 'error', message: msg });
      }
    }
  };

  const mismatchPct = diffState.status === 'done'
    ? (diffState.result.mismatchRatio * 100).toFixed(2)
    : null;

  return (
    <Page
      title="Design Diff"
      actions={
        <Button
          onClick={() => void handleRunDiff()}
          disabled={diffState.status === 'running' || !activeDeviceId}
          variant="primary"
          size="md"
        >
          {diffState.status === 'running' ? 'Running…' : 'Run Diff'}
        </Button>
      }
    >
      <div className="flex flex-col gap-6 max-w-5xl">
        {/* Form */}
        <Card title="Configuration">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Device</label>
              {connectedDevices.length === 0 ? (
                <span className="text-sm text-slate-500">No device connected</span>
              ) : (
                <select
                  value={activeDeviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-200"
                >
                  {connectedDevices.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Figma File Key</label>
              <input
                type="text"
                placeholder="e.g. aBcDeFg123"
                value={fileKey}
                onChange={(e) => setFileKey(e.target.value)}
                className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 w-48"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Figma Node ID</label>
              <input
                type="text"
                placeholder="e.g. 1:23"
                value={nodeId}
                onChange={(e) => setNodeId(e.target.value)}
                className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 w-40"
              />
            </div>
          </div>

          {diffState.status === 'error' && (
            <p className="mt-3 text-xs text-red-400">{diffState.message}</p>
          )}
        </Card>

        {/* 503 — Figma not configured */}
        {diffState.status === 'unconfigured' && (
          <div className="rounded border border-amber-700 bg-amber-900/30 px-4 py-3 text-sm text-amber-300">
            Figma is not configured on this server. Set the <code className="font-mono">FIGMA_TOKEN</code> environment
            variable and restart MobPilot.{' '}
            <span className="underline cursor-pointer text-amber-200">Go to Settings to check integration status.</span>
          </div>
        )}

        {/* Result panels */}
        {diffState.status === 'done' && (
          <>
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-300">Mismatch:</span>
              <Badge
                status={diffState.result.mismatchPixels === 0 ? 'passed' : 'failed'}
              />
              <span className="text-sm text-slate-200 font-mono">
                {diffState.result.mismatchPixels.toLocaleString()} px ({mismatchPct}%)
              </span>
              <span className="text-xs text-slate-500">
                {diffState.result.width}×{diffState.result.height}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <Card title="Reference (Figma)">
                <img
                  src={api.figmaImageUrl(fileKey.trim(), nodeId.trim())}
                  alt="Figma reference"
                  className="w-full rounded border border-slate-700 bg-slate-900 object-contain"
                  style={{ maxHeight: 360 }}
                />
              </Card>

              <Card title="Live Screenshot">
                <img
                  src={`${api.screenshotUrl(activeDeviceId)}?t=${Date.now()}`}
                  alt="Device screenshot"
                  className="w-full rounded border border-slate-700 bg-slate-900 object-contain"
                  style={{ maxHeight: 360 }}
                />
              </Card>

              <Card title="Diff Overlay">
                <img
                  src={`data:image/png;base64,${diffState.result.diffImageBase64}`}
                  alt="Pixel diff"
                  className="w-full rounded border border-slate-700 bg-slate-900 object-contain"
                  style={{ maxHeight: 360 }}
                />
              </Card>
            </div>
          </>
        )}

        {diffState.status === 'idle' && (
          <div className="flex items-center justify-center py-16 text-slate-500 text-sm">
            Configure Figma details above and click Run Diff.
          </div>
        )}

        {diffState.status === 'running' && (
          <div className="flex items-center justify-center py-16 text-slate-400 text-sm">
            Taking screenshot and fetching Figma frame…
          </div>
        )}
      </div>
    </Page>
  );
}
