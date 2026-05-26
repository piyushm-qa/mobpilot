import { useEffect, useRef, useState } from 'react';
import { History, ChevronDown, Plus, Trash2, Check, Pencil } from 'lucide-react';
import type { QASession } from '../store/sessions';

function timeAgo(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'just now';
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function SessionPicker({
  sessions,
  activeSessionId,
  onSelect,
  onNew,
  onDelete,
  onRename,
}: {
  sessions: QASession[];
  activeSessionId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        setRenameId(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const active = sessions.find((s) => s.id === activeSessionId);
  const triggerLabel = active
    ? active.name
    : sessions.length === 0
      ? 'No sessions yet'
      : `${sessions.length} session${sessions.length === 1 ? '' : 's'}`;

  const commitRename = (id: string): void => {
    if (renameDraft.trim().length > 0) {
      onRename(id, renameDraft.trim());
    }
    setRenameId(null);
    setRenameDraft('');
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800/70 px-2.5 py-1 text-[11px] text-zinc-200 transition hover:bg-zinc-800"
        title="Switch between QA sessions in this project"
      >
        <History size={11} className="text-zinc-400" />
        <span className="max-w-[200px] truncate">{triggerLabel}</span>
        <ChevronDown size={10} className="text-zinc-500" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-80 overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl animate-[fadeIn_0.15s_ease-out]">
          {/* New session row */}
          <button
            type="button"
            onClick={() => { setOpen(false); onNew(); }}
            className="flex w-full items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2 text-left text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/10"
          >
            <Plus size={12} />
            New session
          </button>

          {/* Session list */}
          {sessions.length === 0 ? (
            <p className="px-3 py-6 text-center text-[10px] text-zinc-600">
              No sessions yet. Click "New session" or just run the agent to create one.
            </p>
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {sessions.map((s) => {
                const isActive = s.id === activeSessionId;
                const isRenaming = renameId === s.id;
                return (
                  <li
                    key={s.id}
                    className={`group flex items-center gap-2 border-b border-zinc-800/50 px-3 py-2 transition ${
                      isActive ? 'bg-emerald-500/10' : 'hover:bg-zinc-800/60'
                    }`}
                  >
                    {isActive && <Check size={10} className="shrink-0 text-emerald-400" />}
                    <button
                      type="button"
                      onClick={() => { onSelect(s.id); setOpen(false); }}
                      className="flex flex-1 flex-col items-start text-left min-w-0"
                    >
                      {isRenaming ? (
                        <input
                          autoFocus
                          type="text"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={() => commitRename(s.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(s.id);
                            if (e.key === 'Escape') { setRenameId(null); setRenameDraft(''); }
                          }}
                          className="w-full rounded bg-zinc-800 px-1.5 py-0.5 text-[11px] text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
                        />
                      ) : (
                        <span className={`truncate text-[11px] font-medium ${isActive ? 'text-emerald-200' : 'text-zinc-200'}`}>
                          {s.name}
                        </span>
                      )}
                      <span className="text-[9px] text-zinc-600">
                        {s.flowName ? `flow · ${s.flowName} · ` : ''}{s.events.length} events · {timeAgo(s.startedAt)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenameId(s.id);
                        setRenameDraft(s.name);
                      }}
                      className="shrink-0 rounded p-1 text-zinc-600 opacity-0 transition hover:bg-zinc-800 hover:text-zinc-300 group-hover:opacity-100"
                      title="Rename"
                    >
                      <Pencil size={10} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Delete session "${s.name}"?`)) onDelete(s.id);
                      }}
                      className="shrink-0 rounded p-1 text-zinc-600 opacity-0 transition hover:bg-red-900/40 hover:text-red-300 group-hover:opacity-100"
                      title="Delete"
                    >
                      <Trash2 size={10} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
