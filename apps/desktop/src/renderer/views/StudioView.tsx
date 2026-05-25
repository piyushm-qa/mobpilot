import { useRef, useState, useCallback, useEffect } from 'react';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import { BASE, api } from '../api';
import type { VisualDiffResult } from '../api';
import { useDevicesStore } from '../store/devices';
import { useStudioStore } from '../store/studio';
import { AgentTranscript, AgentToolLog } from '../components/AgentTranscript';
import type { ToolEntry } from '../components/AgentTranscript';
import { useLiveScreenshot } from '../hooks/useLiveScreenshot';
import { AppCombobox } from '../components/AppCombobox';
import {
  Bot,
  Circle,
  MoreVertical,
  X,
  Smartphone,
  Home,
  ArrowLeft,
  SquareStack,
  Play,
  Square,
  Send,
  Wrench,
  Settings,
} from 'lucide-react';

// ─── Secondary view names ─────────────────────────────────────────────────────

type SecondaryView =
  | 'Devices'
  | 'Agent'
  | 'Design'
  | 'Logs'
  | 'Metrics'
  | 'Results'
  | 'Suites'
  | 'TestEditor'
  | 'Settings';

const SECONDARY_VIEWS: SecondaryView[] = [
  'Devices',
  'Agent',
  'Design',
  'Logs',
  'Metrics',
  'Results',
  'Suites',
  'TestEditor',
  'Settings',
];

// ─── Lazy view loaders ────────────────────────────────────────────────────────

import { lazy, Suspense } from 'react';

const DevicesView = lazy(() =>
  import('./DevicesView').then((m) => ({ default: m.DevicesView }))
);
const AgentView = lazy(() =>
  import('./AgentView').then((m) => ({ default: m.AgentView }))
);
const DesignView = lazy(() =>
  import('./DesignView').then((m) => ({ default: m.DesignView }))
);
const LogsView = lazy(() =>
  import('./LogsView').then((m) => ({ default: m.LogsView }))
);
const MetricsView = lazy(() =>
  import('./MetricsView').then((m) => ({ default: m.MetricsView }))
);
const ResultsView = lazy(() =>
  import('./ResultsView').then((m) => ({ default: m.ResultsView }))
);
const SuitesView = lazy(() =>
  import('./SuitesView').then((m) => ({ default: m.SuitesView }))
);
const TestEditorView = lazy(() =>
  import('./TestEditorView').then((m) => ({ default: m.TestEditorView }))
);
const SettingsView = lazy(() =>
  import('./SettingsView').then((m) => ({ default: m.SettingsView }))
);

function renderSecondaryView(name: SecondaryView): JSX.Element {
  switch (name) {
    case 'Devices': return <DevicesView />;
    case 'Agent': return <AgentView />;
    case 'Design': return <DesignView />;
    case 'Logs': return <LogsView />;
    case 'Metrics': return <MetricsView />;
    case 'Results': return <ResultsView />;
    case 'Suites': return <SuitesView />;
    case 'TestEditor': return <TestEditorView />;
    case 'Settings': return <SettingsView />;
  }
}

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

// ─── Header bar ───────────────────────────────────────────────────────────────

function StudioHeader({
  activeDevice,
  onOpenView,
}: {
  activeDevice: { id: string; name: string; state: string } | undefined;
  onOpenView: (view: SecondaryView) => void;
}): JSX.Element {
  const [kebabOpen, setKebabOpen] = useState(false);
  const kebabRef = useRef<HTMLDivElement>(null);

  // Close kebab on outside click
  useEffect(() => {
    if (!kebabOpen) return;
    const handler = (e: MouseEvent): void => {
      if (!kebabRef.current?.contains(e.target as Node)) setKebabOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [kebabOpen]);

  const dotColor =
    activeDevice?.state === 'device'
      ? 'text-emerald-500'
      : activeDevice?.state === 'offline' || activeDevice?.state === 'unauthorized'
      ? 'text-amber-400'
      : 'text-red-500';

  const statusLabel = activeDevice
    ? `${activeDevice.name} connected`
    : 'No device';

  const isPulsing = activeDevice?.state === 'device';

  return (
    <header className="flex h-12 items-center justify-between border-b border-slate-800/70 bg-slate-900/60 px-4 backdrop-blur-sm shrink-0">
      {/* Brand */}
      <div className="flex items-center gap-2">
        <Bot size={18} className="text-emerald-400" />
        <span className="text-slate-100 font-semibold tracking-tight text-sm">MobPilot</span>
      </div>

      {/* Status pill */}
      <div className="flex items-center gap-1.5 rounded-full border border-slate-700/60 bg-slate-800/60 px-3 py-1 text-xs text-slate-300">
        <Circle
          size={8}
          className={`fill-current ${dotColor} ${isPulsing ? 'animate-[pulse-dot_2s_ease-in-out_infinite]' : ''}`}
        />
        <span>{statusLabel}</span>
      </div>

      {/* Kebab menu */}
      <div ref={kebabRef} className="relative">
        <button
          type="button"
          onClick={() => setKebabOpen((v) => !v)}
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          aria-label="Open views menu"
        >
          <MoreVertical size={16} />
        </button>

        {kebabOpen && (
          <div className="absolute right-0 top-full z-50 mt-1 w-44 rounded-xl border border-slate-700/60 bg-slate-900 p-1 shadow-2xl animate-[fadeIn_0.15s_ease-out]">
            {SECONDARY_VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => { setKebabOpen(false); onOpenView(v); }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
              >
                {v === 'Settings' ? <Settings size={12} className="text-slate-500" /> : <Wrench size={12} className="text-slate-500" />}
                {v}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

// ─── Devices column ───────────────────────────────────────────────────────────

function DevicesColumn({
  selectedDeviceId,
  onSelect,
}: {
  selectedDeviceId: string;
  onSelect: (id: string) => void;
}): JSX.Element {
  const { devices, refresh } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device' || d.state === 'offline' || d.state === 'unauthorized');

  // Poll every 5s
  useEffect(() => {
    void refresh();
    const interval = setInterval(() => { void refresh(); }, 5000);
    return () => clearInterval(interval);
  }, [refresh]);

  return (
    <div className="flex flex-col gap-2 w-56 shrink-0 animate-[fadeIn_0.25s_ease-out]">
      <div className="rounded-xl border border-slate-800/70 bg-slate-900/60 backdrop-blur-sm p-3 flex flex-col gap-2 overflow-auto flex-1">
        <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Devices</h3>
        {connectedDevices.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
            <Smartphone size={24} className="text-slate-700" />
            <span className="text-[11px] text-slate-600">No devices detected</span>
          </div>
        ) : (
          connectedDevices.map((d) => {
            const isActive = d.id === selectedDeviceId;
            const isOnline = d.state === 'device';
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => onSelect(d.id)}
                className={`rounded-lg border p-2.5 text-left transition ${
                  isActive
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-slate-800/60 bg-slate-800/40 hover:border-slate-700 hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  <Circle
                    size={7}
                    className={`fill-current shrink-0 ${
                      isOnline ? 'text-emerald-500' : 'text-amber-400'
                    }`}
                  />
                  <span className="text-[11px] font-medium text-slate-200 truncate">{d.name || d.id}</span>
                </div>
                <div className="text-[10px] text-slate-500 truncate pl-3">
                  Bridge: {isOnline ? (
                    <span className="text-emerald-400">Active</span>
                  ) : (
                    <span className="text-slate-600">Idle</span>
                  )}
                </div>
                <div className="mt-1.5 flex gap-1 pl-3">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); void api.startBridge(d.id); }}
                    className="rounded px-1.5 py-0.5 text-[10px] bg-slate-700/60 text-slate-300 hover:bg-slate-700 transition"
                  >
                    Bridge
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); void api.stopBridge(d.id); }}
                    className="rounded px-1.5 py-0.5 text-[10px] bg-slate-700/60 text-slate-300 hover:bg-red-900/60 hover:text-red-300 transition"
                  >
                    Stop
                  </button>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ─── Center mirror ────────────────────────────────────────────────────────────

function CenterMirror({
  deviceId,
  running,
}: {
  deviceId: string;
  running: boolean;
}): JSX.Element {
  const { src: liveSrc, lastFrameMs, fps } = useLiveScreenshot(deviceId || undefined, 700, running);

  const fpsLabel = fps !== null ? `${fps} fps` : '— fps';
  const frameLabel =
    lastFrameMs !== null
      ? `${(lastFrameMs / 1000).toFixed(1)}s ago`
      : '—';

  return (
    <div className="flex-1 flex flex-col items-center justify-center min-h-0 animate-[fadeIn_0.25s_ease-out]">
      {!deviceId ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <Smartphone size={48} className="text-slate-700" />
          <span className="text-sm text-slate-600">Connect a device to begin</span>
        </div>
      ) : (
        <>
          {/* Frame metadata */}
          <div className="mb-2 text-[11px] text-slate-500 font-mono flex items-center gap-2">
            <span className="text-emerald-500">●</span>
            <span>live · {frameLabel} · {fpsLabel}</span>
          </div>

          {/* Phone bezel */}
          <div
            className="border-[10px] border-slate-800 rounded-[2.25rem] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.03)] bg-slate-950 overflow-hidden"
            style={{
              maxHeight: 'calc(100vh - 180px)',
              maxWidth: '280px',
              width: '100%',
              aspectRatio: '9/19.5',
            }}
          >
            {liveSrc ? (
              <img
                src={liveSrc}
                alt="Live device screen"
                className="h-full w-full object-contain object-center"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[11px] text-slate-600 text-center px-4">
                Waiting for screenshot…
              </div>
            )}
          </div>

          {/* Navigation pill buttons */}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => { void pressKey(deviceId, 'HOME'); }}
              className="flex items-center gap-1 rounded-full border border-slate-700/60 bg-slate-800/60 px-3 py-1.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              title="Home"
            >
              <Home size={12} />
            </button>
            <button
              type="button"
              onClick={() => { void pressKey(deviceId, 'BACK'); }}
              className="flex items-center gap-1 rounded-full border border-slate-700/60 bg-slate-800/60 px-3 py-1.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              title="Back"
            >
              <ArrowLeft size={12} />
            </button>
            <button
              type="button"
              onClick={() => { void pressKey(deviceId, 'APP_SWITCH'); }}
              className="flex items-center gap-1 rounded-full border border-slate-700/60 bg-slate-800/60 px-3 py-1.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              title="Recent apps"
            >
              <SquareStack size={12} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Agent column ──────────────────────────────────────────────────────────────

function AgentColumn({
  events,
  tools,
  running,
  goal,
  onGoalChange,
  onRunGoal,
  onStop,
}: {
  events: AgentEvent[];
  tools: ToolEntry[];
  running: boolean;
  goal: string;
  onGoalChange: (v: string) => void;
  onRunGoal: () => void;
  onStop: () => void;
}): JSX.Element {
  const transcriptRef = useRef<HTMLDivElement>(null);

  // Auto-scroll transcript
  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' });
  }, [events]);

  return (
    <div className="w-80 shrink-0 flex flex-col gap-3 min-h-0 animate-[fadeIn_0.25s_ease-out]">
      {/* Agent transcript */}
      <div className="flex-1 flex flex-col min-h-0 rounded-xl border border-slate-800/70 bg-slate-900/60 backdrop-blur-sm p-3">
        <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">Agent Activity</h3>
        <div
          ref={transcriptRef}
          className="flex-1 overflow-auto min-h-0 space-y-1"
        >
          <AgentTranscript events={events} running={running} />
        </div>

        {/* Divider + tool log */}
        {tools.length > 0 && (
          <>
            <div className="my-2 border-t border-slate-800/80" />
            <div className="shrink-0 overflow-auto" style={{ maxHeight: '120px' }}>
              <AgentToolLog tools={tools} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Bottom cockpit bar ────────────────────────────────────────────────────────

function CockpitBar({
  activeDeviceId,
  packageName,
  onPackageChange,
  fileKey,
  onFileKeyChange,
  nodeId,
  onNodeIdChange,
  goal,
  onGoalChange,
  running,
  onStart,
  onStop,
}: {
  activeDeviceId: string;
  packageName: string;
  onPackageChange: (v: string) => void;
  fileKey: string;
  onFileKeyChange: (v: string) => void;
  nodeId: string;
  onNodeIdChange: (v: string) => void;
  goal: string;
  onGoalChange: (v: string) => void;
  running: boolean;
  onStart: () => void;
  onStop: () => void;
}): JSX.Element {
  return (
    <div className="h-16 shrink-0 border-t border-slate-800/70 bg-slate-900/40 backdrop-blur-sm">
      <div className="flex h-full items-center gap-3 px-4">
        {/* Package combobox */}
        <AppCombobox
          deviceId={activeDeviceId}
          value={packageName}
          onChange={onPackageChange}
          disabled={running}
        />

        {/* Divider */}
        <div className="h-6 w-px bg-slate-800" />

        {/* Figma fileKey */}
        <input
          type="text"
          placeholder="fileKey"
          value={fileKey}
          onChange={(e) => onFileKeyChange(e.target.value)}
          disabled={running}
          className="w-28 rounded-lg border border-slate-700/60 bg-slate-800/60 px-2 py-1.5 font-mono text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 disabled:opacity-40"
        />

        {/* Figma nodeId */}
        <input
          type="text"
          placeholder="nodeId"
          value={nodeId}
          onChange={(e) => onNodeIdChange(e.target.value)}
          disabled={running}
          className="w-20 rounded-lg border border-slate-700/60 bg-slate-800/60 px-2 py-1.5 font-mono text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 disabled:opacity-40"
        />

        {/* Divider */}
        <div className="h-6 w-px bg-slate-800" />

        {/* Goal input — grows to fill */}
        <input
          type="text"
          placeholder="Goal — describe what you want the agent to do…"
          value={goal}
          onChange={(e) => onGoalChange(e.target.value)}
          disabled={running}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !running && goal.trim()) onStart();
          }}
          className="flex-1 rounded-lg border border-slate-700/60 bg-slate-800/60 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 disabled:opacity-40"
        />

        {/* Start / Stop */}
        {running ? (
          <button
            type="button"
            onClick={onStop}
            className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-500"
          >
            <Square size={12} />
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={onStart}
            disabled={!activeDeviceId && !goal.trim()}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
          >
            <Play size={12} />
            Run
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Secondary view overlay ───────────────────────────────────────────────────

function SecondaryOverlay({
  view,
  onClose,
}: {
  view: SecondaryView;
  onClose: () => void;
}): JSX.Element {
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#0d0e12] animate-[fadeIn_0.2s_ease-out]">
      <div className="flex h-12 items-center justify-between border-b border-slate-800/70 bg-slate-900/60 px-4 shrink-0">
        <span className="text-sm font-semibold text-slate-100">{view}</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          aria-label="Close"
        >
          <X size={16} />
        </button>
      </div>
      <div className="flex-1 overflow-auto">
        <Suspense fallback={
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            Loading…
          </div>
        }>
          {renderSecondaryView(view)}
        </Suspense>
      </div>
    </div>
  );
}

// ─── Studio view (root) ───────────────────────────────────────────────────────

export function StudioView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const { events, tools, running, addEvent, setTools, reset, setRunning } = useStudioStore();

  // Input state
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [packageName, setPackageName] = useState('');
  const [fileKey, setFileKey] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [goal, setGoal] = useState('');
  const [error, setError] = useState('');

  // Secondary view overlay
  const [secondaryView, setSecondaryView] = useState<SecondaryView | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const toolCounter = useRef(0);

  const activeDeviceId = selectedDeviceId || connectedDevices[0]?.id || '';
  const activeDevice = devices.find((d) => d.id === activeDeviceId);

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

  // ── E2E run (Start button) ─────────────────────────────────────────────────

  const handleStart = useCallback((): void => {
    if (goal.trim()) {
      void runStream(goal.trim());
    } else if (activeDeviceId && packageName.trim()) {
      const goalText = buildE2EGoal({
        deviceId: activeDeviceId,
        packageName: packageName.trim(),
        fileKey,
        nodeId,
      });
      void runStream(goalText);
    } else {
      setError('Enter a goal or select a device + package to start E2E.');
    }
  }, [goal, activeDeviceId, packageName, fileKey, nodeId, runStream]);

  const handleStop = useCallback((): void => {
    abortRef.current?.abort();
    setRunning(false);
  }, [setRunning]);

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="relative flex h-screen flex-col bg-[#0d0e12] text-slate-200 overflow-hidden">
      {/* Header */}
      <StudioHeader
        activeDevice={activeDevice}
        onOpenView={setSecondaryView}
      />

      {/* Error banner */}
      {error && (
        <div className="shrink-0 border-b border-red-900/60 bg-red-950/40 px-4 py-2 text-xs text-red-300">
          {error}
          <button
            type="button"
            onClick={() => setError('')}
            className="ml-3 text-red-400 hover:text-red-200"
          >
            ×
          </button>
        </div>
      )}

      {/* Three-column workspace */}
      <div
        className="flex flex-1 gap-3 overflow-hidden p-3"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.04) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        {/* Devices column */}
        <DevicesColumn
          selectedDeviceId={activeDeviceId}
          onSelect={setSelectedDeviceId}
        />

        {/* Center mirror */}
        <CenterMirror deviceId={activeDeviceId} running={running} />

        {/* Agent column */}
        <AgentColumn
          events={events}
          tools={tools}
          running={running}
          goal={goal}
          onGoalChange={setGoal}
          onRunGoal={handleStart}
          onStop={handleStop}
        />
      </div>

      {/* Cockpit bar */}
      <CockpitBar
        activeDeviceId={activeDeviceId}
        packageName={packageName}
        onPackageChange={setPackageName}
        fileKey={fileKey}
        onFileKeyChange={setFileKey}
        nodeId={nodeId}
        onNodeIdChange={setNodeId}
        goal={goal}
        onGoalChange={setGoal}
        running={running}
        onStart={handleStart}
        onStop={handleStop}
      />

      {/* Secondary view overlay */}
      {secondaryView && (
        <SecondaryOverlay
          view={secondaryView}
          onClose={() => setSecondaryView(null)}
        />
      )}
    </div>
  );
}
