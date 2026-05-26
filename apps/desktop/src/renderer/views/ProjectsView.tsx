import { useState } from 'react';
import { Bot, Plus, X, FolderOpen, Trash2, Smartphone, Globe } from 'lucide-react';
import { useProjectsStore } from '../store/projects';
import type { QAProject } from '../store/projects';

export function ProjectsView({ onOpen }: { onOpen: (projectId: string) => void }): JSX.Element {
  const { projects, create, remove } = useProjectsStore();
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div className="flex h-screen flex-col bg-[#0a0a0b] text-zinc-200 overflow-hidden">
      {/* Header */}
      <header className="flex h-12 items-center justify-between border-b border-zinc-800/70 bg-zinc-900/80 px-6 backdrop-blur-sm shrink-0">
        <div className="flex items-center gap-2">
          <Bot size={18} className="text-emerald-400" />
          <span className="text-sm font-semibold tracking-tight text-zinc-100">MobPilot</span>
          <span className="ml-3 text-[11px] text-zinc-500">Projects</span>
        </div>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-emerald-400"
        >
          <Plus size={12} />
          New Project
        </button>
      </header>

      {/* Grid */}
      <div className="flex-1 overflow-auto p-8">
        {projects.length === 0 ? (
          <EmptyState onCreate={() => setDialogOpen(true)} />
        ) : (
          <div className="mx-auto max-w-6xl">
            <h1 className="mb-1 text-2xl font-semibold tracking-tight text-zinc-100">Your projects</h1>
            <p className="mb-6 text-sm text-zinc-500">
              Pick a project to open the QA studio, or create a new one.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <NewProjectTile onClick={() => setDialogOpen(true)} />
              {projects.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  onOpen={() => onOpen(p.id)}
                  onRemove={() => {
                    if (confirm(`Delete "${p.name}"? This cannot be undone.`)) remove(p.id);
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {dialogOpen && (
        <NewProjectDialog
          onClose={() => setDialogOpen(false)}
          onCreated={(id) => {
            setDialogOpen(false);
            onOpen(id);
          }}
        />
      )}
    </div>
  );

  function EmptyState({ onCreate }: { onCreate: () => void }): JSX.Element {
    return (
      <div className="mx-auto mt-24 flex max-w-md flex-col items-center text-center">
        <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/60">
          <FolderOpen size={36} className="text-zinc-600" />
        </div>
        <h1 className="mb-2 text-2xl font-semibold tracking-tight text-zinc-100">No projects yet</h1>
        <p className="mb-6 text-sm text-zinc-500">
          Create your first project to start running QA tests. Each project has its own
          app, environment, docs, and custom prompts.
        </p>
        <button
          type="button"
          onClick={onCreate}
          className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400"
        >
          <Plus size={14} />
          Create your first project
        </button>
      </div>
    );
  }
}

function NewProjectTile({ onClick }: { onClick: () => void }): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-44 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-zinc-800 bg-zinc-900/30 transition hover:border-emerald-500/40 hover:bg-emerald-500/5"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900/60 text-zinc-500 transition group-hover:text-emerald-400">
        <Plus size={18} />
      </div>
      <span className="text-sm font-medium text-zinc-400">New Project</span>
    </button>
  );
}

function ProjectCard({
  project,
  onOpen,
  onRemove,
}: {
  project: QAProject;
  onOpen: () => void;
  onRemove: () => void;
}): JSX.Element {
  const PlatformIcon = project.platform === 'Web' ? Globe : Smartphone;
  return (
    <div className="group relative flex h-44 flex-col rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900">
      <button
        type="button"
        onClick={onRemove}
        className="absolute right-2 top-2 rounded p-1 text-zinc-600 opacity-0 transition hover:bg-red-900/40 hover:text-red-300 group-hover:opacity-100"
        title="Delete project"
      >
        <Trash2 size={12} />
      </button>
      <button
        type="button"
        onClick={onOpen}
        className="flex h-full flex-col items-start text-left"
      >
        <div className="mb-2 flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
            <PlatformIcon size={16} />
          </div>
          <span className="rounded-full border border-zinc-800 bg-zinc-950/60 px-2 py-0.5 text-[10px] font-mono text-zinc-400">
            {project.env}
          </span>
        </div>
        <h3 className="mb-0.5 text-sm font-semibold text-zinc-100 truncate w-full">{project.name}</h3>
        <p className="mb-2 truncate font-mono text-[10px] text-zinc-500 w-full">
          {project.packageName || '—'}
        </p>
        {project.module && (
          <p className="text-[10px] text-zinc-600 line-clamp-1">Module · {project.module}</p>
        )}
        <div className="mt-auto text-[10px] text-zinc-600">
          Updated {timeAgo(project.updatedAt)}
        </div>
      </button>
    </div>
  );
}

function NewProjectDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}): JSX.Element {
  const { create } = useProjectsStore();
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<QAProject['platform']>('Mob');
  const [env, setEnv] = useState<QAProject['env']>('Dev');
  const [module, setModule] = useState('');
  const [description, setDescription] = useState('');
  const [startUrl, setStartUrl] = useState('');

  const canCreate = name.trim().length > 0
    && (platform !== 'Web' || startUrl.trim().length > 0);

  const handleCreate = (): void => {
    if (!canCreate) return;
    const p = create({
      name: name.trim(),
      // packageName is set in the Studio for Mob; unused for Web.
      packageName: '',
      platform,
      env,
      module: module.trim(),
      description: description.trim(),
      ...(platform === 'Web' ? { startUrl: startUrl.trim() } : {}),
    });
    onCreated(p.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">New project</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-3">
          <Field label="Project name *" hint="e.g. Property Management">
            <input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </Field>

          <Field label="Module" hint="Optional — area of the app you'll test (e.g. Property Management)">
            <input
              type="text"
              value={module}
              onChange={(e) => setModule(e.target.value)}
              placeholder="e.g. Property Management"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Platform">
              <SegmentedControl
                options={['Mob', 'Web']}
                value={platform}
                onChange={(v) => setPlatform(v as QAProject['platform'])}
              />
            </Field>
            <Field label="Environment">
              <SegmentedControl
                options={['Dev', 'UAT', 'Prod']}
                value={env}
                onChange={(v) => setEnv(v as QAProject['env'])}
              />
            </Field>
          </div>

          {platform === 'Web' && (
            <Field label="Start URL *" hint="The URL the browser opens to on every Run">
              <input
                type="url"
                value={startUrl}
                onChange={(e) => setStartUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
              />
            </Field>
          )}

          <Field label="Description" hint="What does this project test?">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full resize-none rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </Field>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleCreate}
            disabled={!canCreate}
            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Create & Open
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-zinc-500">
        {label}
      </label>
      {children}
      {hint && <p className="mt-0.5 text-[10px] text-zinc-600">{hint}</p>}
    </div>
  );
}

function SegmentedControl({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}): JSX.Element {
  return (
    <div className="flex gap-1 rounded-lg border border-zinc-800 bg-zinc-950/60 p-1">
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onChange(opt)}
          className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition ${
            value === opt
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'text-zinc-500 hover:text-zinc-300'
          }`}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

function timeAgo(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'just now';
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
