import { useState, useEffect, useCallback } from 'react';
import { BASE } from '../api';
import { useProjectsStore } from '../store/projects';
import type { QAProject } from '../store/projects';
import { Bot, Image as ImageIcon, MessageSquare, Wand2, Terminal, FileCode2 } from 'lucide-react';

type ConfigStatus = 'checking' | 'configured' | 'unconfigured' | 'error';

function StatusDot({ status }: { status: ConfigStatus }): JSX.Element {
  const colors: Record<ConfigStatus, string> = {
    checking: 'bg-zinc-500 animate-pulse',
    configured: 'bg-emerald-500',
    unconfigured: 'bg-amber-500',
    error: 'bg-red-500',
  };
  const labels: Record<ConfigStatus, string> = {
    checking: 'Checking…',
    configured: 'Connected',
    unconfigured: 'Not configured',
    error: 'API unreachable',
  };
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 border border-zinc-800 px-2 py-0.5">
      <span className={`h-1.5 w-1.5 rounded-full ${colors[status]}`} />
      <span className="text-[10px] font-medium text-zinc-300">{labels[status]}</span>
    </span>
  );
}

/** Calls /status endpoint; expects { configured: boolean }. */
function useConfigStatus(path: string): ConfigStatus {
  const [status, setStatus] = useState<ConfigStatus>('checking');
  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}${path}`)
      .then((res) => res.json() as Promise<{ configured?: boolean }>)
      .then((data) => {
        if (cancelled) return;
        setStatus(data?.configured ? 'configured' : 'unconfigured');
      })
      .catch(() => { if (!cancelled) setStatus('error'); });
    return () => { cancelled = true; };
  }, [path]);
  return status;
}

export function SettingsView({ projectId }: { projectId: string }): JSX.Element {
  const agentStatus = useConfigStatus('/agent/status');
  const figmaStatus = useConfigStatus('/figma/status');

  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId));
  const updateProject = useProjectsStore((s) => s.update);

  if (!project) {
    return (
      <div className="p-6 text-sm text-zinc-500">
        No project selected. Open a project from the Projects screen first.
      </div>
    );
  }

  const setField = (patch: Partial<QAProject>): void => updateProject(project.id, patch);

  return (
    <div className="h-full overflow-auto bg-[#0a0a0b] p-6">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="mb-2">
          <h1 className="text-lg font-semibold text-zinc-100">Settings</h1>
          <p className="text-xs text-zinc-500">
            Customize how the QA agent runs for <span className="text-zinc-300">{project.name}</span>.
          </p>
        </header>

        {/* ─── Integrations row ─────────────────────────────────────────── */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <IntegrationCard
            icon={<Bot size={14} className="text-emerald-400" />}
            title="Claude Agent"
            description="Headless Claude CLI via the mobpilot MCP server."
            status={agentStatus}
            hint={
              agentStatus === 'unconfigured'
                ? 'Set MOBPILOT_CLAUDE_BIN env var, then restart MobPilot.'
                : 'Used for every QA run.'
            }
          />
          <IntegrationCard
            icon={<ImageIcon size={14} className="text-fuchsia-400" />}
            title="Figma"
            description="Renders flow references for visual diff."
            status={figmaStatus}
            hint={
              figmaStatus === 'unconfigured'
                ? `Save a token to ~/.config/MobPilot/mobpilot.json — { "figmaToken": "..." } — then restart.`
                : 'Used in Phase 2 (visual diff) when the Figma toggle is on.'
            }
          />
        </div>

        {/* ─── Agent behavior ───────────────────────────────────────────── */}
        <SectionCard
          icon={<Wand2 size={14} className="text-emerald-400" />}
          title="Agent behavior"
          hint="Extra instructions prepended to the agent's goal for THIS project. Use for QA conventions, app-specific quirks, language, or 'always check X' rules."
        >
          <textarea
            value={project.agentBehavior ?? ''}
            onChange={(e) => setField({ agentBehavior: e.target.value })}
            rows={5}
            placeholder={'e.g. "Always wait 2s after each navigation. Test in English. Report any text overflow as a P2 bug."'}
            className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/40"
          />
        </SectionCard>

        {/* ─── Pre / Post prompts ───────────────────────────────────────── */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <SectionCard
            icon={<MessageSquare size={14} className="text-sky-400" />}
            title="Pre-execution prompt"
            hint="Runs BEFORE the QA flow starts. Use for setup, login credentials, or 'before-you-start' instructions."
          >
            <textarea
              value={project.customPromptPre ?? ''}
              onChange={(e) => setField({ customPromptPre: e.target.value })}
              rows={4}
              placeholder={'e.g. "Use account qa@example.com / secret. Start from the home screen, not the launcher."'}
              className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-sky-500/40"
            />
          </SectionCard>

          <SectionCard
            icon={<MessageSquare size={14} className="text-amber-400" />}
            title="Post-execution prompt"
            hint="Runs AFTER the agent finishes. Use for cleanup, custom report sections, or follow-up checks."
          >
            <textarea
              value={project.customPromptPost ?? ''}
              onChange={(e) => setField({ customPromptPost: e.target.value })}
              rows={4}
              placeholder={'e.g. "Add a final summary of slow screens (>500ms loads). Logout from the app."'}
              className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </SectionCard>
        </div>

        {/* ─── Custom script ────────────────────────────────────────────── */}
        <SectionCard
          icon={<Terminal size={14} className="text-violet-400" />}
          title="Custom script"
          hint="Absolute path to a shell script the agent can execute via Bash (e.g. deploy logs, ADB helper, custom assertions). Optional."
        >
          <input
            type="text"
            value={project.customScript ?? ''}
            onChange={(e) => setField({ customScript: e.target.value })}
            placeholder="/usr/local/bin/my-qa-helpers.sh"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-violet-500/40"
          />
        </SectionCard>

        {/* ─── Project docs ─────────────────────────────────────────────── */}
        <SectionCard
          icon={<FileCode2 size={14} className="text-emerald-400" />}
          title="Project docs"
          hint="Paste a spec, PRD, or notes describing the app. The agent grounds its testing decisions in this text."
        >
          <textarea
            value={project.docs ?? ''}
            onChange={(e) => setField({ docs: e.target.value })}
            rows={6}
            placeholder={'Paste the spec, PRD, or notes describing the app being tested…'}
            className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/40"
          />
        </SectionCard>

        <p className="pt-2 text-center text-[10px] text-zinc-600">
          Changes save automatically · scoped to this project
        </p>
      </div>
    </div>
  );
}

// ─── Layout primitives ───────────────────────────────────────────────────────

function IntegrationCard({
  icon,
  title,
  description,
  status,
  hint,
}: {
  icon: JSX.Element;
  title: string;
  description: string;
  status: ConfigStatus;
  hint: string;
}): JSX.Element {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-1 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
        </div>
        <StatusDot status={status} />
      </div>
      <p className="text-[11px] text-zinc-500">{description}</p>
      <p className="mt-2 text-[10px] text-zinc-600">{hint}</p>
    </div>
  );
}

function SectionCard({
  icon,
  title,
  hint,
  children,
}: {
  icon: JSX.Element;
  title: string;
  hint: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-1 flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
      </div>
      <p className="mb-3 text-[10px] text-zinc-600">{hint}</p>
      {children}
    </div>
  );
}
