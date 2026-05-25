import type { RunRecord } from './types';

const ESCAPES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);
}

/** Renders a self-contained HTML report for one persisted run. */
export function renderHtmlReport(record: RunRecord): string {
  const { result } = record;
  const rows = result.steps
    .map((step, index) => `
      <tr class="${step.status}">
        <td>${index + 1}</td>
        <td>${escapeHtml(step.action)}</td>
        <td>${step.status}</td>
        <td>${step.durationMs}ms</td>
        <td>${escapeHtml(step.error ?? '')}</td>
      </tr>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(result.name)} — MobPilot run report</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 2rem; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: left; }
    tr.failed { background: #fdecea; }
    tr.passed { background: #eafaf0; }
    tr.skipped { background: #fff8e1; }
  </style>
</head>
<body>
  <h1>${escapeHtml(result.name)} — ${result.status}</h1>
  <p>Device: ${escapeHtml(record.deviceId)} ·
     ${escapeHtml(record.savedAt)} ·
     ${result.durationMs}ms ·
     kind: ${record.kind}</p>
  <table>
    <thead><tr><th>#</th><th>Action</th><th>Status</th><th>Duration</th><th>Error</th></tr></thead>
    <tbody>${rows}
    </tbody>
  </table>
</body>
</html>`;
}
