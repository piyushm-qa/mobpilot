type BadgeStatus = 'passed' | 'failed' | 'skipped' | 'pending' | string;

const STATUS_CLS: Record<string, string> = {
  passed: 'bg-emerald-900 text-emerald-300',
  failed: 'bg-red-900 text-red-300',
  skipped: 'bg-yellow-900 text-yellow-300',
  pending: 'bg-slate-700 text-slate-300',
};

export function Badge({ status }: { status: BadgeStatus }): JSX.Element {
  const cls = STATUS_CLS[status] ?? 'bg-slate-700 text-slate-300';
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}
