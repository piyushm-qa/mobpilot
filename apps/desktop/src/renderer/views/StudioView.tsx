import { useRef, useState, useCallback, useEffect } from 'react';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import { BASE, api } from '../api';
import type { VisualDiffResult } from '../api';
import { useDevicesStore } from '../store/devices';
import { useStudioStore } from '../store/studio';
import { Page, Card, Button } from '../ui';
import { AgentTranscript, AgentToolLog } from '../components/AgentTranscript';
import type { ToolEntry } from '../components/AgentTranscript';
import { useLiveScreenshot } from '../hooks/useLiveScreenshot';

// ─── Quick key-press helper ───────────────────────────────────────────────────

async function pressKey(deviceId: string, key: string): Promise<void> {
  await fetch(`${BASE}/devices/${encodeURIComponent(deviceId)}/input`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pressKey: key }),
  });
}

// ─── Build E2E goal prompt ────────────────────────────────────────────────────

function buildE2EGoal(params: {
  deviceId: string;
  packageName: string;
  fileKey: string;
  nodeId: string;
}): string {
  const { deviceId, packageName, fileKey, nodeId } = params;
  const figmaSection =
    fileKey && nodeId
      ? `\nAfter each major screen change, call mcp__mobpilot__get_screenshot, fetch the Figma reference at fileKey=${fileKey} nodeId=${nodeId}, and compare them. Report any visual mismatch > 5%.\n`
      : '';

  return `Test the Android app \`${packageName}\` end-to-end.

First, list 3–5 key user flows you'll exercise (login, navigation, key features).

Then for each flow, execute it step by step using mcp__mobpilot__execute_dsl. Use start_bridge first, then list_devices to confirm the device serial, then open_app the package, then drive the UI. Use assert_exists / assert_text to verify expected states.
${figmaSection}
Finally, summarize: which flows passed, which failed, and any notable mismatches.

Device serial: ${deviceId}
Target package: ${packageName}`;
}

// ─── Studio view ──────────────────────────────────────────────────────────────

export function StudioView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const { events, tools, running, addEvent, setTools, reset, setRunning } = useStudioStore();

  // Top-bar inputs
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [packageName, setPackageName] = useState('');
  const [fileKey, setFileKey] = useState('');
  const [nodeId, setNodeId] = useState('');

  // Agent inline goal input
  const [goal, setGoal] = useState('');
  const [error, setError] = useState('');

  // Visual diff state
  const [diffResult, setDiffResult] = useState<VisualDiffResult | null>(null);
  const [diffRunning, setDiffRunning] = useState(false);
  const [diffError, setDiffError] = useState('');
  const [figmaError, setFigmaError] = useState('');
  const [showDiffOverlay, setShowDiffOverlay] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const toolCounter = useRef(0);

  const activeDeviceId = selectedDeviceId || connectedDevices[0]?.id || '';
  const activeDevice = connectedDevices.find((d) => d.id === activeDeviceId);

  // Live device mirror
  const { src: liveSrc } = useLiveScreenshot(activeDeviceId || undefined, 700, running);

  // Auto-scroll transcript
  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' });
  }, [events]);

  // ── SSE stream runner ──────────────────────────────────────────────────────

  const runStream = useCallback(async (goalText: string): Promise<void> => {
    setError('');
    reset();
    toolCounter.current = 0;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);

    let res: Response;
    try {
      res = await fetch(`${BASE}/agent/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: goalText }),
        signal: controller.signal,
      });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError('Could not reach the API server.');
      setRunning(false);
      return;
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 503) {
        setError('The Claude agent is not configured. Make sure the `claude` CLI is installed and the MCP server is built.');
      } else if (res.status === 400) {
        setError(`Bad request: ${text.slice(0, 200)}`);
      } else {
        setError(`Server error ${res.status}: ${text.slice(0, 200)}`);
      }
      setRunning(false);
      return;
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const pendingTools: number[] = [];

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';

        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          let event: AgentEvent;
          try {
            event = JSON.parse(frame.slice(6)) as AgentEvent;
          } catch {
            continue;
          }

          addEvent(event);

          if (event.kind === 'tool_use') {
            const id = ++toolCounter.current;
            pendingTools.push(id);
            setTools((prev: ToolEntry[]) => [
              ...prev,
              { id, toolName: event.toolName, input: event.input, status: 'pending' },
            ]);
          } else if (event.kind === 'tool_result') {
            const id = pendingTools.shift();
            if (id !== undefined) {
              const result = event.text;
              const failed = event.isError;
              setTools((prev: ToolEntry[]) =>
                prev.map((t: ToolEntry) =>
                  t.id === id ? { ...t, status: failed ? 'failed' : 'succeeded', result } : t,
                ),
              );
            }
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError('Stream interrupted.');
    } finally {
      setRunning(false);
    }
  }, [addEvent, reset, setRunning, setTools]);

  // ── E2E button ─────────────────────────────────────────────────────────────

  const handleStartE2E = useCallback((): void => {
    if (!activeDeviceId || !packageName.trim()) {
      setError('Select a device and enter a package name before starting E2E.');
      return;
    }
    const goalText = buildE2EGoal({
      deviceId: activeDeviceId,
      packageName: packageName.trim(),
      fileKey,
      nodeId,
    });
    void runStream(goalText);
  }, [activeDeviceId, packageName, fileKey, nodeId, runStream]);

  // ── Inline goal run ────────────────────────────────────────────────────────

  const handleRunGoal = useCallback((): void => {
    if (!goal.trim()) {
      setError('Enter a goal first.');
      return;
    }
    void runStream(goal.trim());
  }, [goal, runStream]);

  const handleStop = useCallback((): void => {
    abortRef.current?.abort();
    setRunning(false);
  }, [setRunning]);

  // ── Visual diff ────────────────────────────────────────────────────────────

  const handleRunDiff = useCallback(async (): Promise<void> => {
    if (!activeDeviceId || !fileKey || !nodeId) {
      setDiffError('Need a connected device and Figma fileKey + nodeId.');
      return;
    }
    setDiffRunning(true);
    setDiffError('');
    setFigmaError('');
    try {
      const result = await api.visualDiff({
        deviceId: activeDeviceId,
        reference: { kind: 'figma', fileKey, nodeId },
      });
      setDiffResult(result);
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiffRunning(false);
    }
  }, [activeDeviceId, fileKey, nodeId]);

  // ── Figma image ────────────────────────────────────────────────────────────

  const figmaImageSrc = fileKey && nodeId ? api.figmaImageUrl(fileKey, nodeId) : null;

  const handleFigmaError = useCallback(async (e: React.SyntheticEvent<HTMLImageElement>): Promise<void> => {
    // Check if it was a 503 (token not configured)
    try {
      const res = await fetch(api.figmaImageUrl(fileKey, nodeId));
      if (res.status === 503) {
        setFigmaError('Figma not configured. Restart MobPilot after setting `figmaToken` in `~/.config/MobPilot/mobpilot.json` or `FIGMA_TOKEN`.');
        return;
      }
    } catch {
      // ignore
    }
    setFigmaError(`Failed to load Figma image: ${(e.target as HTMLImageElement).src}`);
  }, [fileKey, nodeId]);

  // ─────────────────────────────────────────────────────────────────────────

  const mismatchPct = diffResult
    ? (diffResult.mismatchRatio * 100).toFixed(1)
    : null;
  const mismatchPx = diffResult
    ? diffResult.mismatchPixels.toLocaleString()
    : null;

  return (
    <Page
      title="MobPilot · Studio"
      actions={
        <div className="flex items-center gap-3 flex-wrap">
          {/* Device dropdown */}
          <div className="flex flex-col gap-0.5">
            <label className="text-xs text-slate-400">Device</label>
            <select
              value={activeDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              disabled={running}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200"
            >
              {connectedDevices.length === 0 && (
                <option value="">No devices</option>
              )}
              {connectedDevices.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>

          {/* Package name */}
          <div className="flex flex-col gap-0.5">
            <label className="text-xs text-slate-400">Package</label>
            <input
              type="text"
              placeholder="com.example.app"
              value={packageName}
              onChange={(e) => setPackageName(e.target.value)}
              disabled={running}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 w-44"
            />
          </div>

          {/* Figma fileKey + nodeId */}
          <div className="flex flex-col gap-0.5">
            <label className="text-xs text-slate-400">Figma fileKey</label>
            <input
              type="text"
              placeholder="AbCd1234..."
              value={fileKey}
              onChange={(e) => setFileKey(e.target.value)}
              disabled={running}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 w-32"
            />
          </div>
          <div className="flex flex-col gap-0.5">
            <label className="text-xs text-slate-400">nodeId</label>
            <input
              type="text"
              placeholder="1:2"
              value={nodeId}
              onChange={(e) => setNodeId(e.target.value)}
              disabled={running}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 w-20"
            />
          </div>

          {/* Start E2E */}
          {running ? (
            <Button onClick={handleStop} variant="danger" size="md">Stop</Button>
          ) : (
            <Button
              onClick={handleStartE2E}
              disabled={!activeDeviceId || !packageName.trim()}
              variant="primary"
              size="md"
            >
              Start E2E &#x25B6;
            </Button>
          )}
        </div>
      }
    >
      {error && (
        <div className="mb-3 rounded border border-red-700/60 bg-red-950/40 px-4 py-2 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Three-column layout */}
      <div className="flex gap-4 h-[calc(100vh-200px)] min-h-0">

        {/* ── Left col: Figma reference ── */}
        <div className="flex flex-col gap-3 min-h-0" style={{ flex: '0 0 32%' }}>
          <Card title="Figma Reference">
            {figmaError ? (
              <div className="rounded border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
                {figmaError}
              </div>
            ) : figmaImageSrc ? (
              <img
                src={showDiffOverlay && diffResult
                  ? `data:image/png;base64,${diffResult.diffImageBase64}`
                  : figmaImageSrc}
                alt="Figma reference"
                className="w-full rounded border border-slate-700 bg-slate-900 object-contain"
                style={{ maxHeight: 380 }}
                onError={(e) => { void handleFigmaError(e); }}
              />
            ) : (
              <div className="flex items-center justify-center text-center py-10 text-xs text-slate-500 px-2">
                Enter a Figma fileKey + nodeId to load a reference
              </div>
            )}

            {/* Diff controls */}
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <Button
                onClick={() => { void handleRunDiff(); }}
                variant="secondary"
                size="sm"
                disabled={diffRunning || !fileKey || !nodeId || !activeDeviceId}
              >
                {diffRunning ? 'Comparing…' : 'Run visual diff now'}
              </Button>
              {diffResult && (
                <Button
                  onClick={() => setShowDiffOverlay((v) => !v)}
                  variant="secondary"
                  size="sm"
                >
                  {showDiffOverlay ? 'Show Figma' : 'Show Diff'}
                </Button>
              )}
            </div>

            {diffError && (
              <p className="mt-2 text-xs text-red-400">{diffError}</p>
            )}

            {diffResult && (
              <div className="mt-2 rounded bg-slate-700 px-2 py-1 text-xs text-slate-300">
                {mismatchPct}% mismatch · {mismatchPx} px
              </div>
            )}
          </Card>
        </div>

        {/* ── Center col: Live device ── */}
        <div className="flex flex-col gap-3 min-h-0" style={{ flex: '0 0 32%' }}>
          <Card title={activeDevice ? `${activeDevice.name} · live` : 'Device Live'}>
            <div className="relative rounded-2xl border-4 border-slate-600 bg-slate-950 overflow-hidden">
              {liveSrc ? (
                <img
                  src={liveSrc}
                  alt="Live device screen"
                  className="w-full h-auto rounded"
                />
              ) : (
                <div className="flex items-center justify-center py-20 text-xs text-slate-500 text-center px-4">
                  {activeDeviceId
                    ? 'Waiting for screenshot…'
                    : 'Select a device from the dropdown above'}
                </div>
              )}
            </div>

            {/* Quick gesture toolbar */}
            {activeDeviceId && (
              <div className="mt-3 flex gap-2 justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => { void pressKey(activeDeviceId, 'HOME'); }}
                >
                  Home
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => { void pressKey(activeDeviceId, 'BACK'); }}
                >
                  Back
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => { void pressKey(activeDeviceId, 'APP_SWITCH'); }}
                >
                  Recent
                </Button>
              </div>
            )}
          </Card>
        </div>

        {/* ── Right col: Agent activity ── */}
        <div className="flex flex-col gap-3 min-h-0 flex-1">
          {/* Transcript */}
          <div className="flex-1 flex flex-col min-h-0">
            <Card title="Agent Activity">
              <div
                ref={transcriptRef}
                className="overflow-auto"
                style={{ maxHeight: 'calc(100vh - 480px)' }}
              >
                <AgentTranscript
                  events={events}
                  running={running}
                />
              </div>

              {/* Inline goal input */}
              <div className="mt-3 flex gap-2 items-center border-t border-slate-700 pt-3">
                <input
                  type="text"
                  placeholder="goal…"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  disabled={running}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !running) handleRunGoal(); }}
                  className="flex-1 rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                {running ? (
                  <Button onClick={handleStop} variant="danger" size="sm">Stop</Button>
                ) : (
                  <Button
                    onClick={handleRunGoal}
                    disabled={!goal.trim() || !activeDeviceId}
                    variant="primary"
                    size="sm"
                  >
                    &#x25B6;
                  </Button>
                )}
              </div>
            </Card>
          </div>

          {/* Tool log */}
          <Card title="Tool Log">
            <AgentToolLog tools={tools} />
          </Card>
        </div>
      </div>
    </Page>
  );
}
