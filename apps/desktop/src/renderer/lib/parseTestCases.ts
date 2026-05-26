export type TestCaseStatus = 'pending' | 'passed' | 'failed' | 'blocked' | 'skipped';

export interface ParsedTestCase {
  id: string;
  /** TC_LOGIN_001 style id from the agent — falls back to `tc_<n>` if missing. */
  tcId: string;
  title: string;
  module: string;
  flow: string;
  preconditions: string;
  steps: string[];
  expected: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3' | 'P4';
  status: TestCaseStatus;
  /** Raw block of text for copy-out / inspection. */
  raw: string;
}

/**
 * Parses test cases out of free-form agent text. Mirrors the wmt-qa Phase B
 * convention where every TC is numbered (TC_<MODULE>_<NNN>) and grouped by
 * Module + Flow. The agent emits blocks like:
 *
 *   TC_LOGIN_001 — Valid login with correct credentials
 *   Module: Login
 *   Flow: Happy Path
 *   Pre-conditions: User has a valid account
 *   Steps:
 *   1. ...
 *   Expected: redirected to Dashboard
 *   Priority: P0
 *   Status: passed
 *
 * Lenient on field spacing, ordering, markdown wrappers.
 */
export function parseTestCases(transcript: string): ParsedTestCase[] {
  if (!transcript) return [];

  const out: ParsedTestCase[] = [];

  // Find every block that starts with a TC_xxx_NNN id (case-insensitive).
  // Each block runs until the next TC_ heading or end of text.
  const tcRegex = /(?:^|\n)\s*(?:\*\*|#+\s*)?(TC[_-][A-Z0-9_]+[_-]?\d+)\b[^\n]*([\s\S]*?)(?=\n\s*(?:\*\*|#+\s*)?TC[_-][A-Z0-9_]+[_-]?\d+\b|$)/gi;

  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = tcRegex.exec(transcript)) !== null) {
    const tcId = (m[1] ?? '').toUpperCase();
    const body = m[0] ?? '';
    // Title is anything on the same line as the TC id, after the id.
    const firstLine = body.split('\n')[0] ?? '';
    const title = firstLine
      .replace(/(?:^|\n)\s*(?:\*\*|#+\s*)?TC[_-][A-Z0-9_]+[_-]?\d+\b/i, '')
      .replace(/^[\s—–\-:.*]+/, '')
      .replace(/[\s*]+$/, '')
      .trim();

    const grab = (label: string): string => {
      const re = new RegExp(
        `(?:\\*\\*|#+\\s*)?${label}\\s*\\*?\\*?\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*(?:\\*\\*|#+\\s*)?(?:module|flow|pre[- ]?conditions?|preconditions|steps|expected|expected result|priority|status|attachment)\\s*\\*?\\*?\\s*:|$)`,
        'i',
      );
      return (body.match(re)?.[1] ?? '').trim();
    };

    const stepsRaw = grab('steps') || grab('test steps') || grab('steps to reproduce');
    const steps = stepsRaw
      .split(/\n+/)
      .map((s) => s.replace(/^\s*[-*]?\s*\d*[.)]?\s*/, '').trim())
      .filter(Boolean);

    const priorityRaw = grab('priority').match(/P[0-4]/i)?.[0]?.toUpperCase() ?? 'P2';
    const priority = priorityRaw as ParsedTestCase['priority'];

    const statusRaw = grab('status').toLowerCase();
    const status: TestCaseStatus =
      statusRaw.includes('pass') ? 'passed'
      : statusRaw.includes('fail') ? 'failed'
      : statusRaw.includes('block') ? 'blocked'
      : statusRaw.includes('skip') ? 'skipped'
      : 'pending';

    out.push({
      id: `tc_${idx++}`,
      tcId: tcId || `TC_${idx}`,
      title: title || tcId,
      // Be lenient: derive module from the TC id prefix if the agent didn't
      // tag it explicitly. "TC_LOGIN_001" → module "LOGIN".
      module: grab('module') || moduleFromTcId(tcId) || 'Uncategorized',
      flow: grab('flow') || 'General',
      preconditions: grab('pre-conditions') || grab('preconditions') || grab('pre conditions'),
      steps,
      expected: grab('expected result') || grab('expected'),
      priority,
      status,
      raw: body.trim(),
    });
  }

  return out;
}

/** TC_LOGIN_001 → "LOGIN" · TC-FP-002 → "FP" · returns null if the id is bare. */
function moduleFromTcId(tcId: string): string | null {
  const m = tcId.match(/^TC[_-]([A-Z][A-Z0-9_]*?)[_-]?\d+$/i);
  return m && m[1] ? m[1].replace(/_/g, ' ') : null;
}

/** Group test cases as Module → Flow → [TestCase]. */
export function groupTestCases(
  tcs: ParsedTestCase[],
): Record<string, Record<string, ParsedTestCase[]>> {
  const grouped: Record<string, Record<string, ParsedTestCase[]>> = {};
  for (const tc of tcs) {
    (grouped[tc.module] ??= {})[tc.flow] ??= [];
    grouped[tc.module][tc.flow].push(tc);
  }
  return grouped;
}
