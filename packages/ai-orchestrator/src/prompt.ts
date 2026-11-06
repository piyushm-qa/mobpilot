import type { Project, ProjectDoc, SessionMode } from '@mobpilot/shared';

export interface PromptContext {
  project: Project;
  docs: ProjectDoc[];
  mode: SessionMode;
  /** What the user typed as the goal (may be empty for kickoff). */
  goal: string;
  deviceId?: string;
  /** For heal mode: the script + failing run. */
  scriptId?: string;
  runId?: string;
}

const MODE_BRIEF: Record<SessionMode, string> = {
  kickoff:
    'KICKOFF. Read every attached document, then ask me the clarifying questions you need (ask_user), ' +
    'then propose a test plan with test cases and get it approved (request_approval). After approval, ' +
    'save the test cases and continue into automation unless I say otherwise.',
  explore:
    'EXPLORE & GENERATE. Explore the target, record test cases for what you find, then generate and run ' +
    'automation scripts and report bugs. Ask me when scope or data is unclear.',
  generate:
    'GENERATE SCRIPTS. Use the existing test cases (see get_context) to write and run automation scripts. ' +
    'Ask before covering anything not in the test cases.',
  heal:
    'HEAL. A script run failed. Diagnose each failure, propose fixes with request_approval, apply them and re-run. ' +
    'Report real product bugs instead of weakening assertions.',
  chat:
    'Help me with my request. Use the MobPilot tools to act; ask me when something is ambiguous.',
};

/** Keeps the opening prompt compact; long project texts stay fully available via get_context. */
function clip(text: string, max: number, rest: string): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}… (truncated — ${rest})`;
}

/** The first user message of a session: compact context + the mode brief + the goal. */
export function buildRunPrompt(c: PromptContext): string {
  const p = c.project;
  const target = p.platform === 'android'
    ? `Android app ${p.appPackage ?? '(package not set — ask me)'}${c.deviceId ? ` on device ${c.deviceId}` : ' (no device selected — ask me to connect one)'}`
      + (p.startUrl ? ` + web/admin panel ${p.startUrl} (same backend — test both together; see "App + web panel" in the workflow skill)` : '')
    : `Website ${p.startUrl ?? '(URL not set — ask me)'}`;
  const docs = c.docs.length
    ? c.docs.map((d) => `- ${d.name} (${d.kind}) → ${d.textPath ?? d.path}`).join('\n')
    : '- none attached';
  const lines = [
    `# MobPilot session — ${p.name}`,
    '',
    `- Target: ${target}`,
    `- Environment: ${p.env} · Module code: ${p.module || 'GEN'}`,
    p.description ? `- About: ${clip(p.description, 3000, 'the full project description is in get_context')}` : '',
    '- Documents:',
    docs,
    '',
    `**Mode:** ${MODE_BRIEF[c.mode]}`,
    c.scriptId ? `\nScript: ${c.scriptId}${c.runId ? ` · failing run: ${c.runId}` : ''}` : '',
    p.agentInstructions.trim() ? `\n## Project instructions\n${clip(p.agentInstructions.trim(), 12_000, 'the rest is in get_context → project.agentInstructions — read it before acting')}` : '',
    c.goal.trim() ? `\n## My request\n${c.goal.trim()}` : '',
    '',
    'Start by loading the mobpilot-qa-workflow skill and calling get_context.',
  ];
  return lines.filter((l) => l !== '').join('\n').replace(/\n- Documents:\n/, '\n- Documents:\n');
}
