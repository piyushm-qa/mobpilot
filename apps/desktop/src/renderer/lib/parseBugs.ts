export interface ParsedBug {
  id: string;
  title: string;
  steps: string[];
  expected: string;
  actual: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3' | 'P4';
  attachment?: string;
  /** Raw block of text for the "see source" expander. */
  raw: string;
}

/**
 * Parses ClickUp-style bug entries out of free-form agent text. Each entry looks like:
 *
 *   Title: <Module> - <Env>/<Platform> - <defect title>
 *   Steps to Reproduce: 1. … 2. …
 *   Expected Result: …
 *   Actual Result: …
 *   Priority: P0 | P1 | P2 | P3
 *   Attachment: <path>
 *
 * The format is line-based; some fields may span multiple lines until the next "Field:".
 * We're forgiving on spacing, ordering, and missing optional fields.
 */
export function parseBugs(transcript: string): ParsedBug[] {
  if (!transcript) return [];

  const bugs: ParsedBug[] = [];

  // Split on lines that look like the start of a bug entry. We anchor on a
  // "Title:" line and capture everything up to the next "Title:" or end of text.
  // Use a tolerant regex: matches "Title:", "**Title**:", or "### Title:" prefixes.
  const blockRegex = /(?:^|\n)\s*(?:\*\*|#+\s*)?title\s*\*?\*?\s*:\s*([^\n]+)((?:\n(?!(?:\*\*|#+\s*)?title\s*\*?\*?\s*:).+)*)/gi;

  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = blockRegex.exec(transcript)) !== null) {
    const title = match[1]?.trim() ?? '';
    const body = match[2] ?? '';
    if (!title) continue;

    const fieldRegex = (label: string): RegExp =>
      new RegExp(`(?:\\*\\*|#+\\s*)?${label}\\s*\\*?\\*?\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*(?:\\*\\*|#+\\s*)?(?:steps to reproduce|test steps|expected result|actual result|priority|attachment|title)\\s*\\*?\\*?\\s*:|$)`, 'i');

    const grab = (label: string): string => {
      const m = body.match(fieldRegex(label));
      return (m?.[1] ?? '').trim();
    };

    // Accept either "Steps to Reproduce:" (canonical) or "Test Steps:" (legacy)
    const stepsRaw = grab('steps to reproduce') || grab('test steps');
    const steps = stepsRaw
      .split(/\n+/)
      .map((s) => s.replace(/^\s*[-*]?\s*\d*[.)]?\s*/, '').trim())
      .filter(Boolean);

    const priorityRaw = grab('priority').match(/P[0-4]/i)?.[0]?.toUpperCase() ?? 'P3';
    const priority = (priorityRaw as ParsedBug['priority']);
    const attachment = grab('attachment') || undefined;

    bugs.push({
      id: `bug_${idx++}`,
      title,
      steps,
      expected: grab('expected result'),
      actual: grab('actual result'),
      priority,
      attachment,
      raw: `Title: ${title}\n${body}`,
    });
  }

  return bugs;
}
