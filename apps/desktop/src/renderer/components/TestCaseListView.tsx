import { useState, useMemo } from 'react';
import { X, ChevronRight, ChevronDown, Copy, ListChecks, Search, Folder } from 'lucide-react';
import type { ParsedTestCase, TestCaseStatus } from '../lib/parseTestCases';
import { groupTestCases } from '../lib/parseTestCases';

const STATUS_STYLES: Record<TestCaseStatus, { label: string; classes: string }> = {
  pending: { label: 'Pending',  classes: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30' },
  passed:  { label: 'Passed',   classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  failed:  { label: 'Failed',   classes: 'bg-red-500/15 text-red-300 border-red-500/30' },
  blocked: { label: 'Blocked',  classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  skipped: { label: 'Skipped',  classes: 'bg-zinc-500/15 text-zinc-500 border-zinc-700' },
};

const PRIORITY_COLORS: Record<ParsedTestCase['priority'], string> = {
  P0: 'text-red-300',
  P1: 'text-orange-300',
  P2: 'text-amber-300',
  P3: 'text-sky-300',
  P4: 'text-zinc-400',
};

function StatusPill({ status }: { status: TestCaseStatus }): JSX.Element {
  const s = STATUS_STYLES[status];
  return (
    <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${s.classes}`}>
      {s.label}
    </span>
  );
}

/**
 * ClickUp-style test case board, grouped by Module → Flow → Test Cases.
 * Mirrors the wmt-qa Phase B "05-Test-Cases.md" structure: TC_MODULE_NNN
 * numbered, organized hierarchically, sortable / filterable.
 */
export function TestCaseListView({
  testCases,
  projectName,
  onClose,
}: {
  testCases: ParsedTestCase[];
  projectName: string;
  onClose: () => void;
}): JSX.Element {
  const [filter, setFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<TestCaseStatus | 'all'>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [openTcId, setOpenTcId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const lower = filter.toLowerCase();
    return testCases.filter((tc) =>
      (statusFilter === 'all' || tc.status === statusFilter)
      && (!lower
        || tc.title.toLowerCase().includes(lower)
        || tc.module.toLowerCase().includes(lower)
        || tc.flow.toLowerCase().includes(lower)
        || tc.tcId.toLowerCase().includes(lower)),
    );
  }, [testCases, filter, statusFilter]);

  const grouped = useMemo(() => groupTestCases(filtered), [filtered]);

  const counts: Record<TestCaseStatus | 'all', number> = {
    all: testCases.length,
    pending: 0, passed: 0, failed: 0, blocked: 0, skipped: 0,
  };
  for (const tc of testCases) counts[tc.status]++;

  const copyAll = async (): Promise<void> => {
    await navigator.clipboard.writeText(filtered.map((tc) => tc.raw).join('\n\n---\n\n'));
  };

  const toggleModule = (key: string): void =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div className="flex h-full flex-col bg-[#0a0a0b] text-zinc-200">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15">
            <ListChecks size={16} className="text-emerald-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Test cases · {projectName}</h2>
            <p className="text-[11px] text-zinc-500">
              {testCases.length === 0
                ? 'No test cases yet — run the agent to generate them.'
                : `${testCases.length} TC${testCases.length === 1 ? '' : 's'} · ${counts.passed} passed · ${counts.failed} failed · ${counts.pending + counts.blocked + counts.skipped} other`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {testCases.length > 0 && (
            <button
              type="button"
              onClick={() => { void copyAll(); }}
              className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/60 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:bg-zinc-800"
              title="Copy all visible test cases to clipboard"
            >
              <Copy size={11} />
              Copy all
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Tabs + search */}
      <div className="flex items-center gap-1 border-b border-zinc-800 bg-zinc-900/40 px-5 py-2">
        {(['all', 'passed', 'failed', 'pending', 'blocked', 'skipped'] as const).map((s) => {
          const active = statusFilter === s;
          const count = counts[s];
          return (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition ${
                active
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300'
              }`}
            >
              {s}
              <span className={`rounded-full px-1.5 text-[9px] ${
                active ? 'bg-zinc-700 text-zinc-300' : 'bg-zinc-900 text-zinc-600'
              }`}>{count}</span>
            </button>
          );
        })}

        <div className="ml-auto flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/60 px-2 py-1">
          <Search size={11} className="text-zinc-500" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter TCs, modules, flows…"
            className="w-56 bg-transparent text-[11px] text-zinc-100 placeholder-zinc-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Module > Flow > TC hierarchy */}
      <div className="flex-1 overflow-auto">
        {Object.keys(grouped).length === 0 ? (
          <EmptyState message={testCases.length === 0
            ? 'No test cases yet. Run the agent and it will populate this view.'
            : 'No test cases match the current filter.'}
          />
        ) : (
          Object.entries(grouped).map(([moduleName, flows]) => {
            const moduleKey = `module:${moduleName}`;
            const isExpanded = expanded[moduleKey] !== false; // default open
            const tcsInModule = Object.values(flows).flat();
            return (
              <div key={moduleName} className="border-b border-zinc-800/60">
                <button
                  type="button"
                  onClick={() => toggleModule(moduleKey)}
                  className="flex w-full items-center gap-2 bg-zinc-900/60 px-4 py-2 text-left hover:bg-zinc-900"
                >
                  {isExpanded
                    ? <ChevronDown size={12} className="text-zinc-500" />
                    : <ChevronRight size={12} className="text-zinc-500" />}
                  <Folder size={12} className="text-emerald-400/70" />
                  <span className="text-xs font-semibold text-zinc-100">{moduleName}</span>
                  <span className="ml-auto text-[10px] text-zinc-500">{tcsInModule.length} TCs</span>
                </button>

                {isExpanded && Object.entries(flows).map(([flowName, tcs]) => {
                  const flowKey = `flow:${moduleName}:${flowName}`;
                  const isFlowOpen = expanded[flowKey] !== false;
                  return (
                    <div key={flowName} className="border-t border-zinc-800/40">
                      <button
                        type="button"
                        onClick={() => toggleModule(flowKey)}
                        className="flex w-full items-center gap-2 bg-zinc-900/40 px-8 py-1.5 text-left hover:bg-zinc-900/70"
                      >
                        {isFlowOpen
                          ? <ChevronDown size={11} className="text-zinc-600" />
                          : <ChevronRight size={11} className="text-zinc-600" />}
                        <span className="text-[11px] font-medium text-zinc-400">{flowName}</span>
                        <span className="ml-auto text-[10px] text-zinc-600">{tcs.length}</span>
                      </button>

                      {isFlowOpen && (
                        <table className="w-full">
                          <tbody>
                            {tcs.map((tc) => (
                              <TestCaseRow
                                key={tc.id}
                                tc={tc}
                                expanded={openTcId === tc.id}
                                onToggle={() => setOpenTcId(openTcId === tc.id ? null : tc.id)}
                                onCopy={() => { void navigator.clipboard.writeText(tc.raw); }}
                              />
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function TestCaseRow({
  tc,
  expanded,
  onToggle,
  onCopy,
}: {
  tc: ParsedTestCase;
  expanded: boolean;
  onToggle: () => void;
  onCopy: () => void;
}): JSX.Element {
  return (
    <>
      <tr
        onClick={onToggle}
        className={`cursor-pointer border-t border-zinc-800/30 transition hover:bg-zinc-900/40 ${
          expanded ? 'bg-zinc-900/60' : ''
        }`}
      >
        <td className="w-8 pl-12 pr-1 py-2 text-zinc-600">
          <ChevronRight size={10} className={`transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </td>
        <td className="w-28 px-2 py-2">
          <span className="font-mono text-[10px] text-zinc-400">{tc.tcId}</span>
        </td>
        <td className="px-2 py-2">
          <div className="text-xs text-zinc-100 line-clamp-2">{tc.title}</div>
        </td>
        <td className="w-16 px-2 py-2">
          <span className={`font-mono text-[10px] font-semibold ${PRIORITY_COLORS[tc.priority]}`}>{tc.priority}</span>
        </td>
        <td className="w-24 px-2 py-2">
          <StatusPill status={tc.status} />
        </td>
        <td className="w-10 px-2 py-2 text-right">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onCopy(); }}
            className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
            title="Copy TC to clipboard"
          >
            <Copy size={10} />
          </button>
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-zinc-800/30 bg-zinc-950/60">
          <td></td>
          <td colSpan={5} className="px-2 py-3 pr-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {tc.preconditions && (
                <FieldBlock label="Pre-conditions">
                  <p className="text-[11px] text-zinc-300 whitespace-pre-wrap">{tc.preconditions}</p>
                </FieldBlock>
              )}
              {tc.steps.length > 0 && (
                <FieldBlock label="Steps">
                  <ol className="ml-4 list-decimal space-y-0.5 text-[11px] text-zinc-300">
                    {tc.steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                </FieldBlock>
              )}
              {tc.expected && (
                <FieldBlock label="Expected result">
                  <p className="text-[11px] text-emerald-300/90 whitespace-pre-wrap">{tc.expected}</p>
                </FieldBlock>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function FieldBlock({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div>
      <div className="mb-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-600">{label}</div>
      {children}
    </div>
  );
}

function EmptyState({ message }: { message: string }): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <ListChecks size={32} className="text-zinc-700" />
      <p className="text-xs text-zinc-500">{message}</p>
    </div>
  );
}
