import { useRef, useState, useCallback, useEffect, useMemo } from 'react';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import { BASE, api } from '../api';
import type { VisualDiffResult } from '../api';
import { useDevicesStore } from '../store/devices';
import { useStudioStore } from '../store/studio';
import { useProjectsStore } from '../store/projects';
import { AgentTranscript, AgentToolLog } from '../components/AgentTranscript';
import type { ToolEntry } from '../components/AgentTranscript';
import { useLiveScreenshot } from '../hooks/useLiveScreenshot';
import { AppCombobox } from '../components/AppCombobox';
import { FigmaFlowPicker, type Flow } from '../components/FigmaFlowPicker';
import { ResizeHandle } from '../components/ResizeHandle';
import { BugListView } from '../components/BugListView';
import { parseBugs, type ParsedBug } from '../lib/parseBugs';
import { TestCaseListView } from '../components/TestCaseListView';
import { parseTestCases } from '../lib/parseTestCases';
import { SessionPicker } from '../components/SessionPicker';
import { useSessionsStore } from '../store/sessions';
import { ScriptPanel } from '../components/ScriptPanel';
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
  Image as ImageIcon,
  Eye,
  EyeOff,
  ChevronLeft,
  Maximize2,
  Bug,
  ArrowDown,
  ListChecks,
  FileCode2,
  RefreshCw,
  Globe,
  Terminal,
} from 'lucide-react';

// ─── Secondary view names ─────────────────────────────────────────────────────

type SecondaryView = 'Metrics' | 'Settings';

const SECONDARY_VIEWS: SecondaryView[] = ['Metrics', 'Settings'];

// ─── Lazy view loaders ────────────────────────────────────────────────────────

import { lazy, Suspense } from 'react';

const MetricsView = lazy(() =>
  import('./MetricsView').then((m) => ({ default: m.MetricsView }))
);
const SettingsView = lazy(() =>
  import('./SettingsView').then((m) => ({ default: m.SettingsView }))
);

function renderSecondaryView(name: SecondaryView, projectId: string): JSX.Element {
  switch (name) {
    case 'Metrics': return <MetricsView />;
    case 'Settings': return <SettingsView projectId={projectId} />;
  }
}

// ─── Quick key-press helper ───────────────────────────────────────────────────

async function pressKey(deviceId: string, key: string): Promise<void> {
  // The backend expects an InputCommand discriminated union — `{ action: 'key', key }`
  // not `{ pressKey: key }`. Sending the wrong shape silently no-ops on the device.
  const res = await fetch(`${BASE}/devices/${encodeURIComponent(deviceId)}/input`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'key', key }),
  });
  if (!res.ok) {
    console.warn('[pressKey] failed', res.status, await res.text().catch(() => ''));
  }
}

// ─── Auto-title a session from the agent's first meaningful text ──────────────

/**
 * Picks a session title from an AgentEvent. Returns null if the event isn't
 * a useful titling source (e.g. tool_use noise). For text events we grab the
 * first line, strip markdown, and cap at 60 chars. For result events we use
 * the summary the same way. Only fires once per run — see autoTitledRef.
 */
function deriveSessionTitle(event: AgentEvent): string | null {
  if (event.kind === 'text') {
    return cleanTitle(event.text);
  }
  if (event.kind === 'result' && event.summary) {
    return cleanTitle(event.summary);
  }
  return null;
}

function cleanTitle(raw: string): string | null {
  const firstLine = raw
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('═') && !l.startsWith('#'));
  if (!firstLine) return null;
  const cleaned = firstLine
    .replace(/^[*_>`#\-]+\s*/, '')   // strip leading markdown noise
    .replace(/[*_`]+/g, '')           // strip inline markdown
    .replace(/^\[?(you|agent|assistant)\]?:?\s*/i, '')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}…` : cleaned;
}

// ─── Build E2E goal prompt ────────────────────────────────────────────────────

function buildE2EGoal(params: {
  /** Mob: ADB device serial. Web: ignored. */
  deviceId: string;
  /** Mob: target Android package. Web: ignored. */
  packageName: string;
  /** Web: starting URL the browser opens to. Mob: ignored. */
  startUrl?: string;
  /** Required so the agent can call write_script / run_script on it. */
  projectId: string;
  sessionId: string;
  fileKey: string;
  nodeId: string;
  flow?: Flow | null;
  moduleName: string;
  platform: 'Mob' | 'Web';
  env: 'Dev' | 'UAT' | 'Prod';
  visualDiffEnabled: boolean;
  agentBehavior?: string;
  preprompt?: string;
  postprompt?: string;
  customScript?: string;
  docs?: string;
  preLaunched?: boolean;
}): string {
  const {
    deviceId, packageName, startUrl, projectId, sessionId, fileKey, nodeId, flow,
    moduleName, platform, env, visualDiffEnabled,
    agentBehavior, preprompt, postprompt, customScript, docs,
  } = params;
  const isWeb = platform === 'Web';
  const titlePrefix = `${moduleName || packageName || (isWeb ? 'Web App' : 'App')} - ${env}/${platform} -`;
  const wantVisualDiff = visualDiffEnabled && !!fileKey;
  const runtimeName = isWeb ? 'Playwright (web)' : 'Maestro (mobile)';
  const scriptLang = isWeb ? 'javascript' : 'yaml';

  // Customization sections — only rendered when the user filled them in.
  const customSections = [
    agentBehavior?.trim() && `\n═══ AGENT BEHAVIOR (project-specific) ═══\n${agentBehavior.trim()}\n`,
    docs?.trim() && `\n═══ PROJECT DOCS / SPEC ═══\nGround your testing in the following document. Quote it when you spot a divergence between spec and reality.\n\n${docs.trim()}\n`,
    customScript?.trim() && `\n═══ CUSTOM SCRIPT ═══\nA helper script is available at: ${customScript.trim()}\nUse the Bash tool to invoke it whenever it would help (logs, setup, etc.).\n`,
    preprompt?.trim() && `\n═══ PRE-EXECUTION (run these instructions BEFORE Phase 1) ═══\n${preprompt.trim()}\n`,
  ].filter(Boolean).join('');

  const postSection = postprompt?.trim()
    ? `\n═══ POST-EXECUTION (run AFTER Phase 3 bug report) ═══\n${postprompt.trim()}\n`
    : '';

  // ─── Example script per platform (Claude follows this format) ──────────────
  const sampleMaestro = `appId: ${packageName || 'com.example.app'}
---
- launchApp
- assertVisible: "Get Started"
- tapOn: "Get Started"
- assertVisible: "Welcome"
- tapOn: "Continue"
- inputText: "qa@example.com"
- tapOn: "Submit"
- waitForAnimationToEnd
- assertVisible: "Dashboard"`;

  const samplePlaywright = `// Playwright JS — has \`page\` and \`log(...)\` in scope.
await page.goto('${startUrl || 'https://example.com'}', { waitUntil: 'domcontentloaded' });
await page.getByText('Get Started').click();
log('first screen ok');
await page.getByPlaceholder('Email').fill('qa@example.com');
await page.getByRole('button', { name: 'Submit' }).click();
await page.waitForLoadState('networkidle');
if (await page.getByText('Dashboard').isVisible()) {
  log('reached dashboard');
} else {
  throw new Error('Dashboard did not load');
}`;

  const sampleScript = isWeb ? samplePlaywright : sampleMaestro;
  const flowList = flow && flow.frames.length > 0
    ? flow.frames.map((f, i) =>
        wantVisualDiff ? `  ${i + 1}. ${f.name}  →  figmaNodeId="${f.id}"` : `  ${i + 1}. ${f.name}`,
      ).join('\n')
    : '  (no Figma flow selected — discover screens by exploring the app)';

  return `You are a senior QA tester running ${runtimeName}. EXECUTE IMMEDIATELY. Do NOT ask clarifying questions.

═══ RUN CONTEXT ═══
  Platform   : ${platform}
  Project ID : ${projectId}
  Session ID : ${sessionId}
  ${isWeb ? `Start URL  : ${startUrl ?? '(missing — fail fast)'}` : `App package: ${packageName}\n  Device     : ${deviceId}`}
  Environment: ${env}
  Module     : ${moduleName || '(not set)'}
  Flow       : ${flow ? `"${flow.name}" (${flow.frames.length} screens)` : '(none — discover the flow)'}
  Figma      : ${wantVisualDiff ? `ENABLED · fileKey=${fileKey}` : 'DISABLED — skip Phase 2'}
${customSections}

═══ HOW YOU DRIVE THE APP — read this carefully ═══

You DO NOT call low-level UI tools (no tap/swipe MCP). Instead you WRITE A SCRIPT
and then RUN it. MobPilot's Script tab shows what you've written live; the user
can watch + edit it.

Use ONLY these MCP tools (every name is exact):
  • mcp__mobpilot__write_script { projectId, sessionId, content, language: "${scriptLang}" }
      → Replace the active flow script. Call this whenever you want to add steps.
  • mcp__mobpilot__run_script   { projectId, sessionId, platform: "${platform}"${isWeb ? ', startUrl' : ', deviceId'} }
      → Execute the current script. Returns { passed, output, durationMs }.
  • mcp__mobpilot__get_screenshot { ${isWeb ? '' : 'deviceId'} }
      → Captures the current screen (device for Mob, browser for Web).
  • mcp__mobpilot__visual_diff { deviceId, fileKey, nodeId } (Mob only, Phase 2)
  • mcp__mobpilot__list_devices, mcp__mobpilot__start_bridge (Mob only)

The script language is **${scriptLang === 'yaml' ? 'Maestro YAML (https://maestro.mobile.dev)' : 'Playwright (the user script has `page` and `log()` in scope; no `import` needed)'}**.

═══ SCRIPT EXAMPLE — write something LIKE this ═══

\`\`\`${scriptLang}
${sampleScript}
\`\`\`

═══ NON-INTERACTIVE RUN ═══
You are running headless inside MobPilot. There is no human to answer questions.
  • Do NOT call AskUserQuestion / ExitPlanMode / any interactive prompt — they stall the run.
  • If something is truly impossible (device offline, page crash, runner missing),
    stop gracefully and file a Phase 3 bug explaining what blocked you.

${flow && flow.frames.length > 0 ? `Expected flow screens (in order):\n${flowList}\n` : ''}

═══════════════════ PHASE 0 — Test cases (human-centric QA writeup) ═══════════════════

Produce a numbered list of test cases for this flow. Write like a manual QA engineer
would in ClickUp — plain English, NO automation jargon.

Format each test case EXACTLY (the parser is line-based):

  TC_${(moduleName || 'GENERAL').replace(/\s+/g, '_').toUpperCase()}_001 — <plain-English one-line title>
  Module: ${moduleName || flow?.name || 'General'}
  Flow: <sub-flow name (e.g. "Happy Path", "Validation", "Network errors")>
  Pre-conditions: <what must be true before steps>
  Steps:
  1. <user action in plain English>
  2. <user action in plain English>
  Expected: <what the user should see, in plain English>
  Priority: P0 | P1 | P2 | P3

Cover: happy path, empty fields, invalid input, network failure, back navigation,
accessibility. Aim for 10–25 test cases. Readable by a non-technical PM.

═══════════════════ PHASE 1 — Execute the flow ═══════════════════

This is the main work. ${isWeb ? 'Drive the browser' : 'Drive the device'} end-to-end:

  1. Build the script: call write_script with content covering the whole happy path.
     Keep it tight — one step per user action. Use the language conventions shown
     in the example above.

  2. Run it: call run_script. Capture the output.

  3. If it passed: take screenshots between key transitions using get_screenshot
     so the bugs (if any from edge cases) can reference real visuals.

  4. If it failed: read the failure line, fix the script (call write_script again
     to update only the broken steps), re-run. Two retries max — then file a
     functional bug.

  5. After the happy path, do ONE focused edge case from Phase 0 — usually the
     back-button journey or empty-field validation. Same write_script → run_script
     loop.

End Phase 1 with a one-line summary per screen / per scenario:
  - happy path: PASSED / FAILED — <reason>
  - back-button journey: PASSED / FAILED — <reason>

${wantVisualDiff ? `═══════════════════ PHASE 2 — Visual diff vs Figma ═══════════════════

Only Mob projects. For each flow screen, navigate to it (rerun a slice of the
script that lands on that screen), then call:
  mcp__mobpilot__visual_diff { deviceId: "${deviceId}", fileKey: "${fileKey}", nodeId: "<screen's figmaNodeId>" }
A mismatchRatio > 0.05 is a visual bug. Record (screen name, mismatchRatio).
` : `═══════════════════ PHASE 2 — SKIPPED ═══════════════════
Figma comparison is off${isWeb ? ' (web project)' : ''}. Do NOT call visual_diff.
`}
═══════════════════ PHASE 3 — Final ClickUp-style bug report ═══════════════════

Combine functional issues (Phase 1) + visual mismatches (Phase 2). For EACH issue
output the template below VERBATIM. The parser is line-based — exact field names.

If no issues, output exactly:
  ALL CHECKS PASSED for ${flow ? `flow "${flow.name}"` : 'this run'}

═══ WRITE LIKE A HUMAN QA TESTER ═══

DO write:  "Login to the application", "Tap Save Property", "The duplicate
validation triggers too early", "An error toast appears with no message text"

DO NOT write:  references to write_script / run_script / mcp__mobpilot__ /
Playwright APIs / Maestro YAML keys. The bug must read like a tester's writeup
that a non-technical PM will skim.

Bug template:

  Title: ${titlePrefix} <one-line defect title>
  Steps to Reproduce:
  1. <user action in plain English>
  2. <user action in plain English>
  Expected Result:
  <one short paragraph, user-facing terms>
  Actual Result:
  <one short paragraph, user-facing terms>
  Priority: P0 | P1 | P2 | P3
  Attachment: <path to the screenshot for the failing step>

Priority guide:
  P0 — Blocker / crash / can't proceed   P2 — Minor functional defect
  P1 — Major flow broken, has workaround   P3 — Cosmetic / polish

Gold reference example (match this exactly):

  Title: Property Management - Dev/Mob - Duplicate user validation for Property Master and Organization Master is triggered at incorrect stage
  Steps to Reproduce:
  1. Login to the application
  2. Navigate to Property Management
  3. Select an Organization that already has an Organization Master assigned
  4. Add the same user as Property Master
  5. Click on Save Property
  Expected Result:
  The system should validate and display a proper error message only when the user clicks "Save Property," preventing the same user from being assigned as both Organization Master and Property Master.
  Actual Result:
  The duplicate validation/error is triggered during the "Add Property Master" action itself instead of during the final Save Property action.
  Priority: P1
  Attachment: /tmp/captures/property_master_duplicate.png

One bug per defect, separated by a blank line. No bullet lists, no markdown
headers on field names, no code fences.
${postSection}`;
}


// ─── Header bar ───────────────────────────────────────────────────────────────

function StudioHeader({
  activeDevice,
  onOpenView,
  projectName,
  onBackToProjects,
  sessionPicker,
}: {
  activeDevice: { id: string; name: string; state: string } | undefined;
  onOpenView: (view: SecondaryView) => void;
  projectName: string;
  onBackToProjects: () => void;
  sessionPicker?: React.ReactNode;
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
    <header className="relative z-50 flex h-12 items-center justify-between border-b border-zinc-800/70 bg-zinc-900/80 px-4 backdrop-blur-sm shrink-0">
      {/* Brand + project crumb */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBackToProjects}
          className="flex items-center gap-1 rounded-md px-1.5 py-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
          title="Back to projects"
        >
          <ChevronLeft size={14} />
          <Bot size={16} className="text-emerald-400" />
        </button>
        <span className="text-zinc-600 text-xs">/</span>
        <span className="text-zinc-100 font-semibold tracking-tight text-sm truncate max-w-[280px]">{projectName}</span>
      </div>

      {/* Session picker + status pill */}
      <div className="flex items-center gap-2">
        {sessionPicker}
        <div className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/60 px-3 py-1 text-xs text-zinc-300">
          <Circle
            size={8}
            className={`fill-current ${dotColor} ${isPulsing ? 'animate-[pulse-dot_2s_ease-in-out_infinite]' : ''}`}
          />
          <span>{statusLabel}</span>
        </div>
      </div>

      {/* Kebab menu */}
      <div ref={kebabRef} className="relative">
        <button
          type="button"
          onClick={() => setKebabOpen((v) => !v)}
          className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
          aria-label="Open views menu"
        >
          <MoreVertical size={16} />
        </button>

        {kebabOpen && (
          <div className="absolute right-0 top-full z-[60] mt-1 w-44 rounded-xl border border-zinc-800 bg-zinc-900 p-1 shadow-2xl animate-[fadeIn_0.15s_ease-out]">
            {SECONDARY_VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => { setKebabOpen(false); onOpenView(v); }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-zinc-100"
              >
                {v === 'Settings' ? <Settings size={12} className="text-zinc-500" /> : <Wrench size={12} className="text-zinc-500" />}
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
      <div className="rounded-xl border border-zinc-800/70 bg-zinc-900/60 backdrop-blur-sm p-3 flex flex-col gap-2 overflow-auto flex-1">
        <h3 className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">Devices</h3>
        {connectedDevices.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
            <Smartphone size={24} className="text-zinc-700" />
            <span className="text-[11px] text-zinc-600">No devices detected</span>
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
                    : 'border-zinc-800/60 bg-zinc-800/40 hover:border-zinc-700 hover:bg-zinc-800/70'
                }`}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  <Circle
                    size={7}
                    className={`fill-current shrink-0 ${
                      isOnline ? 'text-emerald-500' : 'text-amber-400'
                    }`}
                  />
                  <span className="text-[11px] font-medium text-zinc-200 truncate">{d.name || d.id}</span>
                </div>
                <div className="text-[10px] text-zinc-500 truncate pl-3">
                  Bridge: {isOnline ? (
                    <span className="text-emerald-400">Active</span>
                  ) : (
                    <span className="text-zinc-600">Idle</span>
                  )}
                </div>
                <div className="mt-1.5 flex gap-1 pl-3">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); void api.startBridge(d.id); }}
                    className="rounded px-1.5 py-0.5 text-[10px] bg-zinc-700/60 text-zinc-300 hover:bg-zinc-700 transition"
                  >
                    Bridge
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); void api.stopBridge(d.id); }}
                    className="rounded px-1.5 py-0.5 text-[10px] bg-zinc-700/60 text-zinc-300 hover:bg-red-900/60 hover:text-red-300 transition"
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
  showFigma,
  onToggleFigma,
  fileKey,
  nodeId,
  flow,
  figmaWidth,
  onFigmaResize,
  platform,
  projectId,
  startUrl,
}: {
  deviceId: string;
  running: boolean;
  showFigma: boolean;
  onToggleFigma: () => void;
  fileKey: string;
  nodeId: string;
  flow: Flow | null;
  figmaWidth: number;
  onFigmaResize: (w: number) => void;
  platform: 'Mob' | 'Web';
  projectId: string;
  startUrl?: string;
}): JSX.Element {
  const isWeb = platform === 'Web';
  // Mirror source: ADB for Mob, Playwright for Web. Both render in the same
  // phone bezel — Web uses Playwright's 390×844 viewport so it already looks
  // like a phone.
  const sourceUrl = isWeb
    ? api.webScreenshotUrl(projectId, startUrl)
    : deviceId ? api.screenshotUrl(deviceId) : null;
  const { src: liveSrc, lastFrameMs, fps } = useLiveScreenshot(sourceUrl, 700, false);
  void running;

  const fpsLabel = fps !== null ? `${fps} fps` : '— fps';
  const frameLabel =
    lastFrameMs !== null
      ? `${(lastFrameMs / 1000).toFixed(1)}s ago`
      : '—';

  const figmaSrc = showFigma && fileKey && nodeId ? api.figmaImageUrl(fileKey, nodeId) : null;
  const [figmaError, setFigmaError] = useState(false);
  useEffect(() => { setFigmaError(false); }, [figmaSrc]);

  return (
    <div className="flex-1 flex flex-col items-center justify-center min-h-0 px-4 animate-[fadeIn_0.25s_ease-out]">
      {!isWeb && !deviceId ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <Smartphone size={44} className="text-zinc-700" />
          <span className="text-sm text-zinc-500">Connect a device to begin</span>
        </div>
      ) : isWeb && !startUrl ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <Smartphone size={44} className="text-zinc-700" />
          <span className="text-sm text-zinc-500">Web project is missing a Start URL</span>
          <span className="text-[10px] text-zinc-600">Edit the project to add one</span>
        </div>
      ) : (
        <>
          {/* Top toolbar: fps badge + Figma toggle */}
          <div className="self-stretch mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-0.5 text-[10px] font-mono text-zinc-400">
                {fpsLabel}
              </span>
              <span className="text-[10px] text-zinc-600 font-mono">{frameLabel}</span>
            </div>
            <button
              type="button"
              onClick={onToggleFigma}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-medium transition ${
                showFigma
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
              }`}
              title="Toggle Figma reference side-by-side"
            >
              {showFigma ? <Eye size={11} /> : <EyeOff size={11} />}
              Figma
            </button>
          </div>

          {/* Phone + Figma row */}
          <div className="flex w-full items-stretch justify-center gap-6 min-h-0">
            {/* Figma panel: multi-frame strip when a flow is selected, single image otherwise */}
            {showFigma && (
              <div className="flex min-w-0 flex-col items-stretch animate-[fadeIn_0.2s_ease-out]" style={{ width: figmaWidth }}>
                {flow && flow.frames.length > 0 ? (
                  <FigmaFlowStrip flow={flow} fileKey={fileKey} />
                ) : (
                  <div className="flex flex-col items-center">
                    <div
                      className="border-[8px] border-zinc-800 rounded-[2rem] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04),0_20px_60px_-20px_rgba(0,0,0,0.8)] bg-black overflow-hidden"
                      style={{
                        maxHeight: 'calc(100vh - 240px)',
                        maxWidth: '230px',
                        width: '100%',
                        aspectRatio: '9/19.5',
                      }}
                    >
                      {figmaSrc && !figmaError ? (
                        <img
                          src={figmaSrc}
                          alt="Figma reference"
                          onError={() => setFigmaError(true)}
                          className="h-full w-full object-contain object-center"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-center px-4">
                          <ImageIcon size={32} className="text-zinc-700" />
                          {figmaError ? (
                            <>
                              <span className="text-[10px] font-medium text-amber-400">Figma couldn't render this node</span>
                              <span className="text-[9px] text-zinc-600 leading-tight">Pick a flow below or set fileKey + nodeId</span>
                            </>
                          ) : (
                            <span className="text-[10px] text-zinc-600">Pick a flow to preview screens</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center gap-1.5 rounded-full bg-zinc-900/80 border border-zinc-800 px-2.5 py-0.5">
                      <Circle size={6} className="fill-fuchsia-500 text-fuchsia-500" />
                      <span className="text-[10px] font-medium text-zinc-300">figma</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Drag handle between Figma and device */}
            {showFigma && (
              <ResizeHandle
                width={figmaWidth}
                onResize={onFigmaResize}
                min={240}
                max={900}
                direction="left"
              />
            )}

            {/* Device mirror — phone bezel for Mob, flat browser frame for Web */}
            <div className={`flex flex-col items-center ${isWeb ? 'flex-1 min-w-0' : 'shrink-0'}`}>
              {/* Outer body with soft ambient glow */}
              <div
                className="relative"
                style={isWeb ? {
                  // Web: 16:10 desktop-ish frame, fills the available column width
                  maxHeight: 'calc(100vh - 230px)',
                  width: '100%',
                  aspectRatio: '16/10',
                } : {
                  // Mob: vertical phone bezel
                  maxHeight: 'calc(100vh - 230px)',
                  maxWidth: '340px',
                  width: '100%',
                  aspectRatio: '9/19.5',
                }}
              >
                {/* Ambient glow behind the phone */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute -inset-6 rounded-[3rem] opacity-60 blur-2xl"
                  style={{
                    background:
                      'radial-gradient(ellipse at center, rgba(16,185,129,0.18), rgba(99,102,241,0.10) 45%, transparent 70%)',
                  }}
                />

                {isWeb ? (
                  /* Web: flat browser-style frame — no phone bezel */
                  <div
                    className="relative h-full w-full overflow-hidden rounded-xl border border-zinc-800 bg-black"
                    style={{
                      boxShadow:
                        '0 24px 60px -20px rgba(0,0,0,0.8), inset 0 0 0 1px rgba(255,255,255,0.04)',
                    }}
                  >
                    {liveSrc ? (
                      <img
                        src={liveSrc}
                        alt="Live browser"
                        className="h-full w-full object-contain object-center"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-[11px] text-zinc-600 text-center px-4">
                        Waiting for browser…
                      </div>
                    )}
                  </div>
                ) : (
                /* Mob: full phone chassis */
                <div
                  className="relative h-full w-full rounded-[2.4rem] p-[3px]"
                  style={{
                    background:
                      'linear-gradient(150deg, #3f3f46 0%, #18181b 35%, #09090b 65%, #27272a 100%)',
                    boxShadow:
                      '0 30px 80px -20px rgba(0,0,0,0.85), 0 8px 20px -10px rgba(16,185,129,0.18), inset 0 0 0 1px rgba(255,255,255,0.06)',
                  }}
                >
                  {/* Inner bezel */}
                  <div
                    className="relative h-full w-full overflow-hidden rounded-[2.2rem] bg-black"
                    style={{
                      boxShadow:
                        'inset 0 0 0 1px rgba(255,255,255,0.06), inset 0 0 0 4px #0a0a0b, inset 0 0 22px rgba(0,0,0,0.7)',
                    }}
                  >
                    {/* Screen content */}
                    <div className="relative h-full w-full">
                      {liveSrc ? (
                        <img
                          src={liveSrc}
                          alt="Live device screen"
                          className="h-full w-full object-contain object-center"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-[11px] text-zinc-600 text-center px-4">
                          Waiting for screen…
                        </div>
                      )}

                      {/* Dynamic-island-style pill */}
                      <div className="pointer-events-none absolute left-1/2 top-2 z-10 h-[18px] w-[88px] -translate-x-1/2 rounded-full bg-black shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]" />

                      {/* Subtle screen glare overlay */}
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(135deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.0) 30%, rgba(255,255,255,0.0) 70%, rgba(255,255,255,0.03) 100%)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Side buttons — purely decorative */}
                  <span
                    aria-hidden
                    className="absolute left-[-3px] top-[18%] h-7 w-[3px] rounded-l-sm bg-zinc-700/70"
                  />
                  <span
                    aria-hidden
                    className="absolute left-[-3px] top-[28%] h-12 w-[3px] rounded-l-sm bg-zinc-700/70"
                  />
                  <span
                    aria-hidden
                    className="absolute left-[-3px] top-[42%] h-12 w-[3px] rounded-l-sm bg-zinc-700/70"
                  />
                  <span
                    aria-hidden
                    className="absolute right-[-3px] top-[26%] h-16 w-[3px] rounded-r-sm bg-zinc-700/70"
                  />
                </div>
                )}
              </div>

              {/* Status pill below phone */}
              <div className="mt-4 flex items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 shadow-[0_4px_18px_-6px_rgba(0,0,0,0.6)]">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-200">live</span>
                </div>
              </div>
            </div>
          </div>

          {/* Navigation pill buttons — branched by platform */}
          {isWeb ? (
            <BrowserNavBar projectId={projectId} />
          ) : (
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => { void pressKey(deviceId, 'HOME'); }}
              className="flex items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60 h-7 w-7 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
              title="Home"
            >
              <Home size={11} />
            </button>
            <button
              type="button"
              onClick={() => { void pressKey(deviceId, 'BACK'); }}
              className="flex items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60 h-7 w-7 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
              title="Back"
            >
              <ArrowLeft size={11} />
            </button>
            <button
              type="button"
              onClick={() => { void pressKey(deviceId, 'APP_SWITCH'); }}
              className="flex items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60 h-7 w-7 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
              title="Recent apps"
            >
              <SquareStack size={11} />
            </button>
          </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── Browser nav bar (Web projects only) ─────────────────────────────────────

function BrowserNavBar({ projectId }: { projectId: string }): JSX.Element {
  const [url, setUrl] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [pending, setPending] = useState(false);

  const click = async (action: 'back' | 'forward' | 'reload'): Promise<void> => {
    setPending(true);
    try {
      const r = await api.webNav(projectId, action);
      setUrl(r.url);
      setDraftUrl(r.url);
    } catch (e) {
      console.warn('[web nav]', e);
    } finally {
      setPending(false);
    }
  };

  const goto = async (): Promise<void> => {
    if (!draftUrl.trim()) return;
    setPending(true);
    try {
      const r = await api.webGoto(projectId, draftUrl.trim());
      setUrl(r.url);
      setDraftUrl(r.url);
    } catch (e) {
      console.warn('[web goto]', e);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="mt-2 flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => { void click('back'); }}
        disabled={pending}
        className="flex items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60 h-7 w-7 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
        title="Back"
      >
        <ArrowLeft size={11} />
      </button>
      <button
        type="button"
        onClick={() => { void click('forward'); }}
        disabled={pending}
        className="flex items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60 h-7 w-7 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
        title="Forward"
      >
        <ArrowLeft size={11} className="rotate-180" />
      </button>
      <button
        type="button"
        onClick={() => { void click('reload'); }}
        disabled={pending}
        className="flex items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/60 h-7 w-7 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
        title="Reload"
      >
        <RefreshCw size={11} />
      </button>
      <input
        type="text"
        value={draftUrl}
        onChange={(e) => setDraftUrl(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void goto(); }}
        placeholder={url || 'Enter URL — Enter to go'}
        className="w-56 rounded-full border border-zinc-800 bg-zinc-900/60 px-3 py-1 font-mono text-[10px] text-zinc-200 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/40"
      />
    </div>
  );
}

// ─── scrcpy mirror toggle ─────────────────────────────────────────────────────

function ScrcpyToggle({ deviceId }: { deviceId: string }): JSX.Element {
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toggle = async (): Promise<void> => {
    setErr(null);
    setPending(true);
    try {
      if (running) {
        await api.stopMirror(deviceId);
        setRunning(false);
      } else {
        await api.startMirror(deviceId);
        setRunning(true);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'failed');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => { void toggle(); }}
        disabled={pending}
        title={running ? 'Close scrcpy mirror window' : 'Open real-time scrcpy mirror in a new window'}
        className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-semibold uppercase tracking-wider transition ${
          running
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
            : 'border-zinc-800 bg-zinc-900/90 text-zinc-300 hover:bg-zinc-800'
        } disabled:opacity-40`}
      >
        <Maximize2 size={10} />
        {pending ? '…' : running ? 'scrcpy on' : 'scrcpy'}
      </button>
      {err && (
        <p className="absolute left-0 top-full mt-1 whitespace-nowrap text-[9px] text-amber-400">{err}</p>
      )}
    </div>
  );
}

// ─── Pre-run confirmation modal ───────────────────────────────────────────────

function FlowConfirmModal({
  flow,
  fileKey,
  packageName,
  onCancel,
  onConfirm,
}: {
  flow: Flow;
  fileKey: string;
  packageName: string;
  onCancel: () => void;
  onConfirm: () => void;
}): JSX.Element {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
      <div className="w-full max-w-2xl rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
        <div className="border-b border-zinc-800 px-5 py-4">
          <h2 className="text-sm font-semibold text-zinc-100">Confirm flow before running</h2>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Verify this is the right flow and the screens below match what you expect to test in
            <span className="ml-1 font-mono text-zinc-300">{packageName}</span>.
          </p>
        </div>

        <div className="max-h-80 overflow-y-auto px-5 py-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-200">
              {flow.name}
            </span>
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              {flow.frames.length} screens
            </span>
            <span className="ml-auto text-[10px] text-zinc-600">on page · {flow.page}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {flow.frames.map((f, i) => (
              <div key={f.id} className="flex flex-col items-center">
                <div className="mb-1 max-w-full self-start truncate text-[9px] text-zinc-500">
                  {i + 1}. {f.name}
                </div>
                <img
                  src={api.figmaImageUrl(fileKey, f.id)}
                  alt={f.name}
                  loading="lazy"
                  className="aspect-[9/19.5] w-full rounded-md border border-zinc-700 bg-black object-contain"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-800 px-5 py-3">
          <p className="text-[10px] text-zinc-500">
            Phase 1 = QA the app · Phase 2 = visual diff each screen · Phase 3 = ClickUp bug report
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800"
            >
              Wrong flow — cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              Right flow — start QA
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Multi-frame Figma strip ─────────────────────────────────────────────────

function FigmaFlowStrip({ flow, fileKey }: { flow: Flow; fileKey: string }): JSX.Element {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Flow header — mimics the "Onboarding Screens / Ready for dev" chip in Figma */}
      <div className="mb-3 flex items-center gap-2 self-start">
        <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-200">
          {flow.name}
        </span>
        <span className="flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
          {flow.frames.length} screens
        </span>
      </div>

      {/* 2-column vertical grid — slim tiles so the live device still fits on the right */}
      <div
        className="grid grid-cols-2 gap-x-2.5 gap-y-3 overflow-y-auto overflow-x-hidden pb-2 pr-1"
        style={{ maxHeight: 'calc(100vh - 250px)' }}
      >
        {flow.frames.map((frame, idx) => (
          <FlowScreenTile key={frame.id} frame={frame} fileKey={fileKey} index={idx} />
        ))}
      </div>
    </div>
  );
}

function FlowScreenTile({
  frame,
  fileKey,
  index,
}: {
  frame: { id: string; name: string };
  fileKey: string;
  index: number;
}): JSX.Element {
  const [err, setErr] = useState(false);
  return (
    <div
      className="flex flex-col items-center animate-[fadeIn_0.25s_ease-out]"
      style={{ animationDelay: `${index * 30}ms` }}
    >
      <div className="mb-1 max-w-full self-start truncate font-mono text-[9px] text-zinc-500">{frame.name}</div>
      <div
        className="w-full overflow-hidden rounded-[1.25rem] border-[5px] border-zinc-800 bg-black shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04),0_14px_40px_-18px_rgba(0,0,0,0.8)]"
        style={{ aspectRatio: '9/19.5' }}
      >
        {err ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-3 text-center">
            <ImageIcon size={20} className="text-zinc-700" />
            <span className="text-[9px] text-amber-400">render failed</span>
          </div>
        ) : (
          <img
            src={api.figmaImageUrl(fileKey, frame.id)}
            alt={frame.name}
            loading="lazy"
            onError={() => setErr(true)}
            className="h-full w-full object-contain object-center"
          />
        )}
      </div>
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
  width,
  replyDraft,
  onReplyDraftChange,
  onReply,
  canReply,
  activeTab,
  onTabChange,
  parsedBugs,
  parsedTestCases,
  manualBugs,
  onAddManualBug,
  onRemoveManualBug,
  projectName,
  projectModule,
  capturedScreenshots,
  projectId,
  sessionId,
  platform,
  deviceId,
  startUrl,
}: {
  events: AgentEvent[];
  tools: ToolEntry[];
  running: boolean;
  goal: string;
  onGoalChange: (v: string) => void;
  onRunGoal: () => void;
  onStop: () => void;
  width: number;
  replyDraft: string;
  onReplyDraftChange: (v: string) => void;
  onReply: () => void;
  canReply: boolean;
  activeTab: 'agent' | 'testcases' | 'bugs' | 'script';
  onTabChange: (t: 'agent' | 'testcases' | 'bugs' | 'script') => void;
  parsedBugs: ParsedBug[];
  parsedTestCases: import('../lib/parseTestCases').ParsedTestCase[];
  manualBugs: ParsedBug[];
  onAddManualBug: (b: Omit<ParsedBug, 'id' | 'raw'>) => void;
  onRemoveManualBug: (id: string) => void;
  projectName: string;
  projectModule?: string;
  capturedScreenshots: { data: string; mimeType: string }[];
  // Script tab inputs
  projectId: string;
  sessionId: string | null;
  platform: 'Mob' | 'Web';
  deviceId?: string;
  startUrl?: string;
}): JSX.Element {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const toolLogRef = useRef<HTMLDivElement>(null);
  const [stickToBottom, setStickToBottom] = useState(true);

  // Track whether the user is at (or near) the bottom of the transcript so we
  // only auto-follow when they haven't scrolled up to read older messages.
  const handleScroll = useCallback(() => {
    const el = transcriptRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setStickToBottom(nearBottom);
  }, []);

  // Auto-scroll on every event (transcript) AND every tool change (tool log).
  // Skip if the user has scrolled up — they're reading history.
  useEffect(() => {
    if (!stickToBottom) return;
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    const tl = toolLogRef.current;
    if (tl) tl.scrollTop = tl.scrollHeight;
  }, [events, tools, stickToBottom]);

  const jumpToBottom = useCallback(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setStickToBottom(true);
  }, []);

  return (
    <div className="shrink-0 flex flex-col gap-3 min-h-0 animate-[fadeIn_0.25s_ease-out]" style={{ width }}>
      {/* Agent panel — tabbed: Agent / Test Cases / Bugs */}
      <div className="flex-1 flex flex-col min-h-0 rounded-xl border border-zinc-700 bg-zinc-800/70 backdrop-blur-sm shadow-[0_0_0_1px_rgba(255,255,255,0.02)_inset] overflow-hidden">
        {/* Tab bar */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-700/80 bg-zinc-900/70 px-2 py-1.5">
          <div className="flex items-center gap-0.5">
            {([
              { id: 'agent',     label: 'Agent',      icon: <Bot size={11} />,        count: null },
              { id: 'testcases', label: 'Test Cases', icon: <ListChecks size={11} />, count: parsedTestCases.length },
              { id: 'bugs',      label: 'Bugs',       icon: <Bug size={11} />,        count: parsedBugs.length + manualBugs.length },
              { id: 'script',    label: 'Script',     icon: <FileCode2 size={11} />,  count: null },
            ] as const).map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onTabChange(t.id)}
                  className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-semibold uppercase tracking-wider transition ${
                    active
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300'
                  }`}
                >
                  {t.icon}
                  {t.label}
                  {t.count !== null && t.count > 0 && (
                    <span className={`rounded-full px-1.5 text-[9px] ${
                      active ? 'bg-zinc-700 text-zinc-200' : 'bg-zinc-900 text-zinc-500'
                    }`}>{t.count}</span>
                  )}
                </button>
              );
            })}
          </div>
          {running && (
            <span className="flex items-center gap-1 pr-1 text-[10px] font-medium text-emerald-300">
              <Circle size={6} className="fill-emerald-400 text-emerald-400 animate-pulse" />
              live
            </span>
          )}
        </div>

        {/* Tab content — only Agent tab renders the transcript / tools / reply */}
        {activeTab === 'testcases' && (
          <div className="flex-1 min-h-0">
            <TestCaseListView
              testCases={parsedTestCases}
              projectName={projectName}
              onClose={() => onTabChange('agent')}
            />
          </div>
        )}
        {activeTab === 'bugs' && (
          <div className="flex-1 min-h-0">
            <BugListView
              bugs={parsedBugs}
              manualBugs={manualBugs}
              onAddManualBug={onAddManualBug}
              onRemoveManualBug={onRemoveManualBug}
              projectName={projectName}
              module={projectModule}
              onClose={() => onTabChange('agent')}
              capturedScreenshots={capturedScreenshots}
            />
          </div>
        )}
        {activeTab === 'script' && (
          <div className="flex-1 min-h-0">
            <ScriptPanel
              projectId={projectId}
              sessionId={sessionId}
              platform={platform}
              deviceId={deviceId}
              startUrl={startUrl}
            />
          </div>
        )}
        {activeTab === 'agent' && (
        <div className="flex flex-1 flex-col min-h-0 p-3">
        <div className="relative flex-1 min-h-0">
          <div
            ref={transcriptRef}
            onScroll={handleScroll}
            className="absolute inset-0 overflow-auto space-y-1 text-zinc-200"
          >
            <AgentTranscript events={events} running={running} />
          </div>

          {/* Jump-to-latest button — appears when the user has scrolled away from the bottom */}
          {!stickToBottom && (
            <button
              type="button"
              onClick={jumpToBottom}
              className="absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-medium text-emerald-200 shadow-lg backdrop-blur transition hover:bg-emerald-500/25 animate-[fadeIn_0.15s_ease-out]"
              title="Scroll to latest message"
            >
              <ArrowDown size={10} />
              Jump to latest
            </button>
          )}
        </div>

        {/* Divider + tool log */}
        {tools.length > 0 && (
          <>
            <div className="my-2 border-t border-zinc-700/70" />
            <div ref={toolLogRef} className="shrink-0 overflow-auto" style={{ maxHeight: '120px' }}>
              <AgentToolLog tools={tools} />
            </div>
          </>
        )}

        {/* Reply-to-agent input + quick-actions (only while a session is live) */}
        {canReply && (
          <div className="mt-2 shrink-0 space-y-1.5 animate-[fadeIn_0.2s_ease-out]">
            {/* Quick-action chips for common nudges */}
            <div className="flex flex-wrap gap-1">
              {[
                { label: 'Continue clicking', text: 'Continue clicking through the flow. Don\'t stop or ask — keep tapping the primary CTA on each screen until you reach the end.' },
                { label: 'Tap Next', text: 'Tap the primary "Next" / "Continue" / "Get Started" button on the current screen, then observe again.' },
                { label: 'Try back button', text: 'Press the hardware BACK key and report what happens.' },
                { label: 'Screenshot now', text: 'Take a screenshot of the current screen now.' },
              ].map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => { onReplyDraftChange(q.text); }}
                  className="rounded-full border border-zinc-700 bg-zinc-800/60 px-2 py-0.5 text-[10px] text-zinc-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-200"
                >
                  {q.label}
                </button>
              ))}
            </div>

            {/* Reply input row */}
            <div className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950/60 px-2 py-1.5">
              <Send size={11} className="text-emerald-400 shrink-0" />
              <input
                type="text"
                value={replyDraft}
                onChange={(e) => onReplyDraftChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && replyDraft.trim()) {
                    e.preventDefault();
                    onReply();
                  }
                }}
                placeholder="Reply to the agent…"
                className="flex-1 bg-transparent text-[11px] text-zinc-100 placeholder-zinc-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={onReply}
                disabled={!replyDraft.trim()}
                className="rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-medium text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-40"
              >
                Send
              </button>
            </div>
          </div>
        )}
        </div>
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
  onFlowChange,
  goal,
  onGoalChange,
  running,
  onStart,
  onStop,
  onOpenTerminal,
  autoLaunch,
  onAutoLaunchChange,
  platform,
  startUrl,
}: {
  activeDeviceId: string;
  packageName: string;
  onPackageChange: (v: string) => void;
  fileKey: string;
  onFileKeyChange: (v: string) => void;
  nodeId: string;
  onNodeIdChange: (v: string) => void;
  onFlowChange: (flowId: string, flow: Flow | null) => void;
  goal: string;
  onGoalChange: (v: string) => void;
  running: boolean;
  onStart: () => void;
  onStop: () => void;
  onOpenTerminal: () => void;
  autoLaunch: boolean;
  onAutoLaunchChange: (v: boolean) => void;
  platform: 'Mob' | 'Web';
  startUrl?: string;
}): JSX.Element {
  const isWeb = platform === 'Web';
  return (
    <div className="h-16 shrink-0 border-t border-zinc-800/70 bg-zinc-900/40 backdrop-blur-sm">
      <div className="flex h-full items-center gap-3 px-4">
        {isWeb ? (
          /* Web: show the Start URL as a read-only chip */
          <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5 text-[11px] font-mono text-zinc-300 max-w-[260px]">
            <Globe size={11} className="text-emerald-400 shrink-0" />
            <span className="truncate" title={startUrl}>{startUrl || 'No Start URL'}</span>
          </div>
        ) : (
          /* Mob: device-installed apps dropdown */
          <AppCombobox
            deviceId={activeDeviceId}
            value={packageName}
            onChange={onPackageChange}
            disabled={running}
          />
        )}

        {/* Divider */}
        <div className="h-6 w-px bg-zinc-800" />

        {/* Figma fileKey */}
        <input
          type="text"
          placeholder="Figma file key"
          value={fileKey}
          onChange={(e) => onFileKeyChange(e.target.value)}
          disabled={running}
          className="w-36 rounded-lg border border-zinc-700/60 bg-zinc-800/60 px-2 py-1.5 font-mono text-[11px] text-zinc-200 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 disabled:opacity-40"
        />

        {/* Figma flow picker — sections like "Onboarding Screens" */}
        <div className="w-56 shrink-0">
          <FigmaFlowPicker
            fileKey={fileKey}
            value={nodeId}
            onChange={(id, flow) => onFlowChange(id, flow)}
            disabled={running}
          />
        </div>

        {/* Divider */}
        <div className="h-6 w-px bg-zinc-800" />

        {/* Goal input — grows to fill */}
        <input
          type="text"
          placeholder="Optional — extra QA focus (leave empty to test the selected flow end-to-end)"
          value={goal}
          onChange={(e) => onGoalChange(e.target.value)}
          disabled={running}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !running && goal.trim()) onStart();
          }}
          className="flex-1 rounded-lg border border-zinc-700/60 bg-zinc-800/60 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 disabled:opacity-40"
        />

        {/* Auto-launch toggle — Mob only (Web auto-starts the browser anyway) */}
        {!isWeb && (
        <label
          className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[10px] font-medium transition cursor-pointer ${
            autoLaunch
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-zinc-700/60 bg-zinc-800/60 text-zinc-400 hover:bg-zinc-800'
          }`}
          title="If on, MobPilot opens the app on the device before the agent starts. If off, the agent does it itself."
        >
          <input
            type="checkbox"
            checked={autoLaunch}
            onChange={(e) => onAutoLaunchChange(e.target.checked)}
            disabled={running}
            className="h-3 w-3 accent-emerald-500"
          />
          Auto-launch
        </label>
        )}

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
            className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-emerald-400"
          >
            <Play size={12} />
            Run
          </button>
        )}
        <button
          type="button"
          title="Run in a visible terminal window (debug mode)"
          disabled={running || !goal.trim()}
          onClick={onOpenTerminal}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 disabled:opacity-40"
        >
          <Terminal size={12} />
          Terminal
        </button>
      </div>
    </div>
  );
}

// ─── Secondary view overlay ───────────────────────────────────────────────────

function SecondaryOverlay({
  view,
  onClose,
  projectId,
}: {
  view: SecondaryView;
  onClose: () => void;
  projectId: string;
}): JSX.Element {
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#0d0e12] animate-[fadeIn_0.2s_ease-out]">
      <div className="flex h-12 items-center justify-between border-b border-zinc-800/70 bg-zinc-900/60 px-4 shrink-0">
        <span className="text-sm font-semibold text-zinc-100">{view}</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
          aria-label="Close"
        >
          <X size={16} />
        </button>
      </div>
      <div className="flex-1 overflow-auto">
        <Suspense fallback={
          <div className="flex h-full items-center justify-center text-xs text-zinc-500">
            Loading…
          </div>
        }>
          {renderSecondaryView(view, projectId)}
        </Suspense>
      </div>
    </div>
  );
}

// ─── Studio view (root) ───────────────────────────────────────────────────────

export function StudioView({
  projectId,
  onBackToProjects,
}: {
  projectId: string;
  onBackToProjects: () => void;
}): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const { events, tools, running, addEvent, setTools, reset, setRunning } = useStudioStore();

  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId));
  const updateProject = useProjectsStore((s) => s.update);

  // Input state — initialized from project
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [packageName, setPackageName] = useState(project?.packageName ?? '');
  const [fileKey, setFileKey] = useState(project?.figmaFileKey ?? '');
  const [nodeId, setNodeId] = useState(project?.figmaNodeId ?? '');
  const [goal, setGoal] = useState('');
  const [error, setError] = useState('');
  const [showFigma, setShowFigma] = useState(false);
  const [selectedFlow, setSelectedFlow] = useState<Flow | null>(null);
  // OFF by default — the agent handles bridge + open_app itself unless the user
  // explicitly opts in to having MobPilot pre-launch the app.
  const [autoLaunch, setAutoLaunch] = useState(false);

  // Sessions — each agent run is saved as a session you can switch back to.
  // NOTE: do NOT call s.loadFor(projectId) inside the selector — that mutates
  // the store during render and crashes the renderer (white screen). Instead
  // run loadFor in an effect so the read stays pure.
  const sessions = useSessionsStore((s) => s.byProject[projectId]) ?? [];
  const loadSessionsFor = useSessionsStore((s) => s.loadFor);
  const createSession = useSessionsStore((s) => s.create);
  const appendSessionEvent = useSessionsStore((s) => s.appendEvent);
  const updateSession = useSessionsStore((s) => s.update);
  const removeSession = useSessionsStore((s) => s.remove);
  const renameSession = useSessionsStore((s) => s.rename);
  useEffect(() => { loadSessionsFor(projectId); }, [projectId, loadSessionsFor]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  // Bug + Test case lists (parsed from the run transcript)
  const [activeTab, setActiveTab] = useState<'agent' | 'testcases' | 'bugs' | 'script'>('agent');
  const transcriptText = events
    .map((ev) => (ev.kind === 'text' ? ev.text : ev.kind === 'result' ? ev.summary : ''))
    .filter(Boolean)
    .join('\n\n');
  const parsedBugs = useMemo(() => parseBugs(transcriptText), [transcriptText]);
  const parsedTestCases = useMemo(() => parseTestCases(transcriptText), [transcriptText]);

  // Surface every screenshot the agent captured during the run, in chronological
  // order, so bug attachments can fall back to "the last screen we captured" when
  // the agent emits a path that doesn't exist on disk.
  const capturedScreenshots = useMemo(() => {
    const shots: { data: string; mimeType: string }[] = [];
    for (const ev of events) {
      if (ev.kind === 'tool_result' && ev.images) {
        for (const img of ev.images) shots.push(img);
      }
    }
    return shots;
  }, [events]);

  // Manually added bugs (persisted per project in localStorage)
  const manualBugsKey = `mobpilot.bugs.${projectId}`;
  const [manualBugs, setManualBugs] = useState<ParsedBug[]>(() => {
    try {
      const raw = localStorage.getItem(manualBugsKey);
      return raw ? (JSON.parse(raw) as ParsedBug[]) : [];
    } catch { return []; }
  });
  const persistManualBugs = useCallback((next: ParsedBug[]) => {
    setManualBugs(next);
    localStorage.setItem(manualBugsKey, JSON.stringify(next));
  }, [manualBugsKey]);
  const addManualBug = useCallback((b: Omit<ParsedBug, 'id' | 'raw'>) => {
    const id = `manual_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const raw = [
      `Title: ${b.title}`,
      b.steps.length > 0 ? `Steps to Reproduce:\n${b.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '',
      b.expected ? `Expected Result:\n${b.expected}` : '',
      b.actual ? `Actual Result:\n${b.actual}` : '',
      `Priority: ${b.priority}`,
      b.attachment ? `Attachment: ${b.attachment}` : '',
    ].filter(Boolean).join('\n');
    const bug: ParsedBug = { ...b, id, raw };
    persistManualBugs([bug, ...manualBugs]);
  }, [manualBugs, persistManualBugs]);
  const removeManualBug = useCallback((id: string) => {
    persistManualBugs(manualBugs.filter((b) => b.id !== id));
  }, [manualBugs, persistManualBugs]);

  const totalBugCount = parsedBugs.length + manualBugs.length;

  // Persistent panel widths — drag handles update these, localStorage keeps them across sessions
  const [figmaWidth, setFigmaWidthRaw] = useState<number>(() => {
    const v = Number(localStorage.getItem('mobpilot.studio.figmaWidth'));
    return Number.isFinite(v) && v >= 240 ? v : 360;
  });
  const [agentWidth, setAgentWidthRaw] = useState<number>(() => {
    const v = Number(localStorage.getItem('mobpilot.studio.agentWidth'));
    return Number.isFinite(v) && v >= 240 ? v : 320;
  });
  const setFigmaWidth = useCallback((w: number) => {
    setFigmaWidthRaw(w);
    localStorage.setItem('mobpilot.studio.figmaWidth', String(w));
  }, []);
  const setAgentWidth = useCallback((w: number) => {
    setAgentWidthRaw(w);
    localStorage.setItem('mobpilot.studio.agentWidth', String(w));
  }, []);

  // When user picks a flow we record it and set nodeId to the flow's section id
  // (used for the single-frame fallback). The flow itself drives the multi-frame strip.
  const handleFlowChange = useCallback((flowId: string, flow: Flow | null) => {
    setNodeId(flowId);
    setSelectedFlow(flow);
    if (flow && !showFigma) setShowFigma(true);
  }, [showFigma]);

  // Persist any input edits back to the project so they survive reload
  useEffect(() => {
    if (!project) return;
    if (
      packageName !== (project.packageName ?? '') ||
      fileKey !== (project.figmaFileKey ?? '') ||
      nodeId !== (project.figmaNodeId ?? '')
    ) {
      updateProject(project.id, { packageName, figmaFileKey: fileKey, figmaNodeId: nodeId });
    }
  }, [packageName, fileKey, nodeId, project, updateProject]);

  // Secondary view overlay
  const [secondaryView, setSecondaryView] = useState<SecondaryView | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const toolCounter = useRef(0);
  // Has this run already been auto-titled? Prevents the name from churning
  // every time the agent emits more text.
  const autoTitledRef = useRef(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');

  const activeDeviceId = selectedDeviceId || connectedDevices[0]?.id || '';
  const activeDevice = devices.find((d) => d.id === activeDeviceId);

  // ── SSE stream runner ──────────────────────────────────────────────────────

  const runStream = useCallback(async (goalText: string): Promise<void> => {
    setError('');
    reset();
    setSessionId(null);
    setReplyDraft('');
    toolCounter.current = 0;
    autoTitledRef.current = false;

    // Create a persisted session for this run. The session captures the flow,
    // package, device, transcript, and (later) bugs so the user can switch
    // between multiple QA sessions per project.
    const sessionName = selectedFlow
      ? `${selectedFlow.name} · ${new Date().toLocaleString()}`
      : packageName
        ? `${packageName} · ${new Date().toLocaleString()}`
        : new Date().toLocaleString();
    const newSession = createSession(projectId, {
      name: sessionName,
      flowName: selectedFlow?.name,
      flowId: selectedFlow?.id,
      packageName,
      deviceId: activeDeviceId,
    });
    setActiveSessionId(newSession.id);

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
      if ((e as Error).name !== 'AbortError') {
        const msg = (e as Error).message || String(e);
        setError(`Could not reach the API server. (${msg}) — make sure MobPilot is running and port 8686 is free.`);
      }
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
          let parsed: unknown;
          try {
            parsed = JSON.parse(frame.slice(6));
          } catch {
            continue;
          }

          // The first frame is `{ kind: 'session', sessionId: '...' }` — capture it
          // so we can route /agent/reply messages back to this run.
          if (parsed && typeof parsed === 'object' && 'kind' in parsed
              && (parsed as { kind: string }).kind === 'session') {
            const sid = (parsed as { sessionId?: string }).sessionId;
            if (typeof sid === 'string') setSessionId(sid);
            continue;
          }

          const event = parsed as AgentEvent;
          addEvent(event);
          // Mirror every event into the persisted session for history/replay.
          appendSessionEvent(projectId, newSession.id, event);

          // Auto-rename the session from the agent's conversation. We only fire
          // once per session, and never if the user has manually renamed.
          if (!autoTitledRef.current) {
            const derived = deriveSessionTitle(event);
            if (derived) {
              autoTitledRef.current = true;
              const live = useSessionsStore.getState().byProject[projectId]?.find((s) => s.id === newSession.id);
              if (!live?.nameLocked) {
                updateSession(projectId, newSession.id, { name: derived });
              }
            }
          }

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
      // Persist final endedAt + full event list so the session is replayable
      // even after this run's local state is replaced.
      updateSession(projectId, newSession.id, { endedAt: Date.now() });
    }
  }, [addEvent, appendSessionEvent, createSession, updateSession, projectId,
      selectedFlow, packageName, activeDeviceId, reset, setRunning, setTools]);

  // ── Stop / cleanup helpers ─────────────────────────────────────────────────
  // hardStop MUST be declared before any callback that references it in its deps
  // (handleStart, loadSession, startNewSession) — otherwise React captures
  // `undefined` (TDZ) and the renderer throws ReferenceError on first render.

  const hardStop = useCallback(async (): Promise<void> => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (sessionId) {
      try { await api.stopAgentSession(sessionId); }
      catch (e) { console.warn('[studio] failed to stop backend session', e); }
    }
    setSessionId(null);
    setRunning(false);
  }, [sessionId, setRunning]);

  // ── E2E run (Start button) ─────────────────────────────────────────────────

  const handleStart = useCallback(async (): Promise<void> => {
    // Guard: never let two runs go at once. If one is already in flight, stop
    // it cleanly first (client + backend), then start the new one.
    if (running) {
      await hardStop();
    }
    const isWeb = project?.platform === 'Web';
    // Mob projects need device + package; Web projects need a Start URL.
    if (isWeb) {
      if (!project?.startUrl) {
        setError('Web project is missing a Start URL. Edit the project to set one.');
        return;
      }
    } else if (!activeDeviceId || !packageName.trim()) {
      setError('Connect a device and select a package before starting.');
      return;
    }
    setError('');

    // The agent itself runs start_bridge + open_app as its first MCP calls. We used to
    // pre-launch here, but that surprised users who wanted to verify the device state
    // before the agent started clicking. So pre-launch is now opt-in via the
    // "Auto-launch" toggle in the cockpit.
    if (autoLaunch) {
      try {
        await api.startBridge(activeDeviceId);
        await api.openApp(activeDeviceId, packageName.trim());
      } catch (e) {
        console.warn('[studio] auto-launch failed; agent will retry', e);
      }
    }

    // The actual backend session id is minted server-side; the agent gets it
    // in the first SSE frame. Until then we use a stable placeholder so the
    // Script tab still has a target. We rewrite the prompt to reference the
    // sessionId via a template literal the agent fills in from the init frame.
    const placeholderSession = activeSessionId ?? 'current';

    const structured = buildE2EGoal({
      deviceId: activeDeviceId,
      packageName: packageName.trim(),
      startUrl: project?.startUrl,
      projectId,
      sessionId: placeholderSession,
      fileKey,
      nodeId,
      flow: selectedFlow,
      moduleName: project?.module ?? '',
      platform: project?.platform ?? 'Mob',
      env: project?.env ?? 'Dev',
      visualDiffEnabled: showFigma,
      agentBehavior: project?.agentBehavior,
      preprompt: project?.customPromptPre,
      postprompt: project?.customPromptPost,
      customScript: project?.customScript,
      docs: project?.docs,
      preLaunched: autoLaunch,
    });
    // Free-text goal is appended as extra QA focus (not replacement) so the structured
    // context (device, package, flow, MCP rules) always reaches the agent.
    const goalText = goal.trim()
      ? `${structured}\n\n═══ EXTRA QA FOCUS FROM USER ═══\n${goal.trim()}\n`
      : structured;
    void runStream(goalText);
  }, [goal, activeDeviceId, packageName, fileKey, nodeId, selectedFlow, project, projectId, activeSessionId, showFigma, autoLaunch, running, hardStop, runStream]);

  // When Figma is on + a flow is picked, show a confirmation modal so the user can
  // verify "this is the right flow / right screens" before kicking off a long agent run.
  const [pendingConfirm, setPendingConfirm] = useState(false);
  const handleStartWithConfirm = useCallback((): void => {
    if (showFigma && selectedFlow && selectedFlow.frames.length > 0) {
      setPendingConfirm(true);
      return;
    }
    void handleStart();
  }, [showFigma, selectedFlow, handleStart]);

  const handleStop = useCallback((): void => {
    void hardStop();
  }, [hardStop]);

  const handleOpenTerminal = useCallback((): void => {
    const goalText = goal.trim();
    if (!goalText) return;
    void window.mobpilot.openAgentTerminal(goalText);
  }, [goal]);

  // Switch to a saved session — replay its events into the current studio store
  // so the transcript / bugs / TCs all reflect that historical run.
  const loadSession = useCallback(async (id: string): Promise<void> => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return;
    await hardStop();                  // kill any live agent before switching
    reset();
    setActiveSessionId(id);
    setActiveTab('agent');
    for (const ev of session.events) addEvent(ev);
  }, [sessions, addEvent, reset, hardStop]);

  // Start a fresh session — clears the current view; the next Run will create one.
  const startNewSession = useCallback(async (): Promise<void> => {
    await hardStop();
    reset();
    setActiveSessionId(null);
    setActiveTab('agent');
  }, [reset, hardStop]);

  // Also kill the live agent when the user leaves the studio (back to projects)
  // or unmounts the view. Mounts a cleanup so background runs cannot survive.
  useEffect(() => {
    return () => {
      // Fire-and-forget — abortRef + backend kill are both idempotent.
      abortRef.current?.abort();
      const sid = sessionId;
      if (sid) { void api.stopAgentSession(sid); }
    };
    // We intentionally don't put sessionId in the deps — we only want the
    // cleanup to fire on unmount, not on every sessionId change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReply = useCallback(async (): Promise<void> => {
    const text = replyDraft.trim();
    if (!text || !sessionId) return;
    try {
      await api.agentReply(sessionId, text);
      // Surface the reply in our own transcript so the user sees what they sent.
      addEvent({ kind: 'text', text: `[you] ${text}` } as AgentEvent);
      setReplyDraft('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to send reply');
    }
  }, [replyDraft, sessionId, addEvent]);

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="relative flex h-screen flex-col bg-[#0a0a0b] text-zinc-200 overflow-hidden">
      {/* Header */}
      <StudioHeader
        activeDevice={activeDevice}
        onOpenView={setSecondaryView}
        projectName={project?.name ?? 'Unknown project'}
        onBackToProjects={onBackToProjects}
        sessionPicker={
          <SessionPicker
            sessions={sessions}
            activeSessionId={activeSessionId}
            onSelect={loadSession}
            onNew={startNewSession}
            onDelete={(id) => {
              removeSession(projectId, id);
              if (id === activeSessionId) startNewSession();
            }}
            onRename={(id, name) => renameSession(projectId, id, name)}
          />
        }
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
      <div className="flex flex-1 gap-3 overflow-hidden p-3">
        {/* Devices column — Mob projects only. Web projects have no devices. */}
        {project?.platform !== 'Web' && (
          <DevicesColumn
            selectedDeviceId={activeDeviceId}
            onSelect={setSelectedDeviceId}
          />
        )}

        {/* Center mirror — auto-detects platform and uses the right screenshot source */}
        <CenterMirror
          deviceId={activeDeviceId}
          running={running}
          showFigma={showFigma}
          onToggleFigma={() => setShowFigma((v) => !v)}
          fileKey={fileKey}
          nodeId={nodeId}
          flow={selectedFlow}
          figmaWidth={figmaWidth}
          onFigmaResize={setFigmaWidth}
          platform={project?.platform ?? 'Mob'}
          projectId={projectId}
          startUrl={project?.startUrl}
        />

        {/* Drag handle between mirror and agent */}
        <ResizeHandle
          width={agentWidth}
          onResize={setAgentWidth}
          min={260}
          max={640}
          direction="right"
        />

        {/* Agent column */}
        <AgentColumn
          events={events}
          tools={tools}
          running={running}
          goal={goal}
          onGoalChange={setGoal}
          onRunGoal={handleStart}
          onStop={handleStop}
          width={agentWidth}
          replyDraft={replyDraft}
          onReplyDraftChange={setReplyDraft}
          onReply={() => { void handleReply(); }}
          canReply={running && !!sessionId}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          parsedBugs={parsedBugs}
          parsedTestCases={parsedTestCases}
          manualBugs={manualBugs}
          onAddManualBug={addManualBug}
          onRemoveManualBug={removeManualBug}
          projectName={project?.name ?? 'Project'}
          projectModule={project?.module}
          capturedScreenshots={capturedScreenshots}
          projectId={projectId}
          sessionId={activeSessionId}
          platform={project?.platform ?? 'Mob'}
          deviceId={activeDeviceId || undefined}
          startUrl={project?.startUrl}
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
        onFlowChange={handleFlowChange}
        goal={goal}
        onGoalChange={setGoal}
        running={running}
        onStart={handleStartWithConfirm}
        onStop={handleStop}
        onOpenTerminal={handleOpenTerminal}
        autoLaunch={autoLaunch}
        onAutoLaunchChange={setAutoLaunch}
        platform={project?.platform ?? 'Mob'}
        startUrl={project?.startUrl}
      />

      {/* Pre-run confirmation when Figma diff is enabled */}
      {pendingConfirm && selectedFlow && (
        <FlowConfirmModal
          flow={selectedFlow}
          fileKey={fileKey}
          packageName={packageName}
          onCancel={() => setPendingConfirm(false)}
          onConfirm={() => { setPendingConfirm(false); void handleStart(); }}
        />
      )}

      {/* Secondary view overlay */}
      {secondaryView && (
        <SecondaryOverlay
          view={secondaryView}
          onClose={() => setSecondaryView(null)}
          projectId={projectId}
        />
      )}

    </div>
  );
}
