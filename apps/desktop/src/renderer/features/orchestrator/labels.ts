import { HARNESS_NAME, agentModelLabel, type AgentIssueKind, type AgentNode, type HelperRun, type SessionMode, type TeamStatus } from '@mobpilot/shared';
import type { Tone } from '../../ui';

/** Each agent mode in a few words. */
export const MODE_LABEL: Record<SessionMode, string> = {
  kickoff: 'Kickoff', explore: 'Explore', generate: 'Generate scripts', heal: 'Heal a script', chat: 'Chat',
  regenerate: 'Regenerate test cases', cleanup: 'Clean up test cases', testcases: 'Write test cases', security: 'Security', insights: 'Product insights',
  retest: 'Retest bugs', regression: 'Regression',
};

export const ISSUE_LABEL: Record<AgentIssueKind, string> = {
  error: 'Error', mcp: "Tools didn't connect", waiting: 'Needs your input', stalled: 'Stuck', 'tool-errors': 'Tool calls failing',
  interrupted: 'Interrupted', queued: 'Waiting for a slot', handoff: 'Hand-off waiting', lock: 'Waiting for its phone or portal',
  'helper-drove': 'A helper drove the screen',
};

export const TEAM_STATUS_LABEL: Record<TeamStatus, string> = {
  planning: 'Planning', running: 'Working', done: 'Done', stopped: 'Stopped', error: 'Error', interrupted: 'Interrupted',
};
export const TEAM_STATUS_TONE: Record<TeamStatus, Tone> = {
  planning: 'running', running: 'running', done: 'success', stopped: 'neutral', error: 'danger', interrupted: 'warning',
};

export const HELPER_STATUS_LABEL: Record<HelperRun['status'], string> = { running: 'Working', done: 'Done', error: 'Failed' };
export const HELPER_STATUS_TONE: Record<HelperRun['status'], Tone> = { running: 'running', done: 'success', error: 'danger' };

/** Who an agent is in its run: the lead, the surface a member tests, or what a single agent does. */
export function agentRole(n: Pick<AgentNode, 'role' | 'surface' | 'mode'>): string {
  if (n.role === 'lead') return 'Lead';
  if (n.surface) return `${n.surface.name} agent`;
  return MODE_LABEL[n.mode];
}

/** Problems other than "needs your input", which is waiting, not wrong. */
export const problemCount = (n: Pick<AgentNode, 'issues'>): number => n.issues.filter((i) => i.kind !== 'waiting').length;

/** The model an agent runs on ("Opus 5.5", "GPT-6.2 Sol"); undefined when MobPilot didn't save it (agents from before it did). */
export const modelName = (n: Pick<AgentNode, 'harness' | 'model'>): string | undefined => (n.harness ? agentModelLabel(n.model, n.harness) : undefined);

/** The model and the program that runs it: "GPT-6.2 Sol, on Codex". */
export const modelAndProgram = (n: Pick<AgentNode, 'harness' | 'model'>): string | undefined => (n.harness ? `${modelName(n)}, on ${HARNESS_NAME[n.harness]}` : undefined);
