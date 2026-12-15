import type { AppSettings, Session, SessionMode } from './index';
import { modelHarness, type AgentHarness, type AgentModel } from './agent-models';

// ─── Which model each agent runs on (Settings → Agent) ──────────────────────

/**
 * Every agent that can have its own model: one per kind of session, a team run's lead and its agents (whatever
 * kind of run it is), and the helpers (sub-agents) an agent starts.
 */
export type AgentId = SessionMode | 'lead' | 'member' | 'helper';

/** What runs an agent. An empty model leaves the program on its own default. */
export interface AgentChoice { harness: AgentHarness; model: string }

export const AGENT_GROUPS = ['Research', 'Writing', 'Testing', 'Chat and teams'] as const;
export type AgentGroup = (typeof AGENT_GROUPS)[number];

export interface AgentInfo {
  id: AgentId;
  group: AgentGroup;
  name: string;
  /** What it does, in a few words. */
  summary: string;
  /** The Claude model it runs on until the user picks another. */
  model: string;
  /** Claude Code starts these by itself, so they can only run on a Claude model. */
  claudeOnly?: true;
}

/**
 * The agents and their default models, always Claude's. Accuracy comes first: Opus wherever an agent reads
 * requirements, chooses tests or decides pass or fail. Sonnet only where its work is run and checked at once.
 */
export const AGENTS: readonly AgentInfo[] = [
  { id: 'kickoff', group: 'Research', name: 'Kickoff', summary: 'Reads your documents and plans the testing', model: 'claude-opus-5-5' },
  { id: 'explore', group: 'Research', name: 'Explore', summary: 'Walks through the app and finds what to test', model: 'claude-opus-5-5' },
  { id: 'insights', group: 'Research', name: 'Product insights', summary: 'Reviews the product and suggests what to improve', model: 'claude-opus-5-5' },
  { id: 'testcases', group: 'Writing', name: 'Generate test cases', summary: 'Writes test cases from your documents', model: 'claude-opus-5-5' },
  { id: 'regenerate', group: 'Writing', name: 'Regenerate test cases', summary: 'Writes a new set in place of the old one', model: 'claude-opus-5-5' },
  { id: 'cleanup', group: 'Writing', name: 'Clean up test cases', summary: 'Finds the ones to merge or remove', model: 'claude-opus-5-5' },
  { id: 'generate', group: 'Writing', name: 'Generate scripts', summary: 'Writes Appium and Playwright scripts', model: 'claude-sonnet-5-5' },
  { id: 'heal', group: 'Writing', name: 'Fix failing scripts', summary: 'Finds out why a script failed and repairs it', model: 'claude-opus-5-5' },
  { id: 'regression', group: 'Testing', name: 'Regression', summary: 'Tests what you have again after a change', model: 'claude-opus-5-5' },
  { id: 'retest', group: 'Testing', name: 'Retest bugs', summary: 'Checks whether reported bugs are fixed', model: 'claude-opus-5-5' },
  { id: 'security', group: 'Testing', name: 'Security', summary: 'Looks for security problems', model: 'claude-opus-5-5' },
  { id: 'chat', group: 'Chat and teams', name: 'Chat', summary: 'Answers you and does one-off jobs', model: 'claude-opus-5-5' },
  { id: 'lead', group: 'Chat and teams', name: 'Team lead', summary: 'Plans a team run and follows its agents', model: 'claude-opus-5-5' },
  { id: 'member', group: 'Chat and teams', name: 'Team agents', summary: 'One for each portal or phone in a team run', model: 'claude-opus-5-5' },
  { id: 'helper', group: 'Chat and teams', name: 'Helpers', summary: 'Sub-agents that read for a Claude agent', model: 'claude-opus-5-5', claudeOnly: true },
];

export const AGENT_IDS = AGENTS.map((a) => a.id) as readonly AgentId[];

export const agentInfo = (id: AgentId): AgentInfo => AGENTS.find((a) => a.id === id) ?? AGENTS.find((a) => a.id === 'chat')!;

type ModelSettings = Pick<AppSettings, 'agents' | 'agentModel'> | null | undefined;

/** The Claude model an agent runs on when nothing was chosen for it: the one model earlier versions had for every agent, else its default. */
const claudeModel = (settings: ModelSettings, id: AgentId): AgentChoice =>
  ({ harness: 'claude', model: settings?.agentModel?.trim() || agentInfo(id).model });

/** What an agent runs on now: what the user chose for it, else its Claude model. */
export function agentChoice(settings: ModelSettings, id: AgentId): AgentChoice {
  const own = settings?.agents?.[id];
  return own && choiceProblem(id, own) === undefined ? own : claudeModel(settings, id);
}

/** Which of the agents a session is: in a team run its lead or one of the team's agents, else its kind. */
export const sessionAgentId = (s: Pick<Session, 'mode' | 'role'>): AgentId => s.role ?? s.mode;

/**
 * What a session's conversation runs on. It keeps the program it started with. Sessions from before this was saved
 * are Claude's, even when their agent has been given a Codex model since.
 */
export function sessionChoice(settings: ModelSettings, s: Pick<Session, 'mode' | 'role' | 'harness' | 'model'>): AgentChoice {
  if (s.harness) return { harness: s.harness, model: s.model ?? '' };
  const now = agentChoice(settings, sessionAgentId(s));
  return now.harness === 'claude' ? now : claudeModel(settings, sessionAgentId(s));
}

/** Why an agent can't run on this, in words for the user; undefined when it can. */
export function choiceProblem(id: AgentId, choice: AgentChoice): string | undefined {
  if (choice.harness === 'codex' && agentInfo(id).claudeOnly) return `${agentInfo(id).name} can only run on a Claude model.`;
  const of = modelHarness(choice.model);
  if (of && of !== choice.harness) return `${choice.model} runs on ${of === 'codex' ? 'Codex' : 'Claude Code'}, not on ${choice.harness === 'codex' ? 'Codex' : 'Claude Code'}.`;
  return undefined;
}

/** One choice for every agent that can run on it ("Use one model for all"); the others are left out. */
export function oneModelForAll(choice: AgentChoice): Partial<Record<AgentId, AgentChoice>> {
  return Object.fromEntries(AGENTS.filter((a) => choiceProblem(a.id, choice) === undefined).map((a) => [a.id, choice]));
}

export const sameChoice = (a: AgentChoice, b: AgentChoice): boolean => a.harness === b.harness && a.model === b.model;

/** Whether an agent runs on something else than its default model. */
export const isChosen = (settings: ModelSettings, id: AgentId): boolean =>
  !sameChoice(agentChoice(settings, id), { harness: 'claude', model: agentInfo(id).model });

// ─── The programs that run agents ───────────────────────────────────────────

/** A model the signed-in Codex account can use. MobPilot may not know its price yet. */
export interface CodexModel extends Pick<AgentModel, 'id' | 'name'> {
  summary?: string;
  price?: AgentModel['price'];
  recommended?: boolean;
}

/** Whether a program can run agents on this PC. */
export interface HarnessInfo {
  ready: boolean;
  /** One line: what is ready, or what is missing and what to do about it. */
  detail: string;
  version?: string;
  path?: string;
}

/** Both programs, and the models Codex offers this account (`GET /agents/models`). */
export interface AgentHarnesses {
  claude: HarnessInfo;
  codex: HarnessInfo & { models: CodexModel[] };
}
