import { DEFAULT_DEPTH, TEST_DEPTH_HINT, TEST_DEPTH_LABEL, appIds, projectUrlName, projectUrls, projectWebTabs, type DevicePlatform, type Project, type ProjectDoc, type SessionMode, type TestDepth } from '@mobpilot/shared';

export interface PromptContext {
  project: Project;
  docs: ProjectDoc[];
  mode: SessionMode;
  /** What the user typed as the goal (may be empty for kickoff). */
  goal: string;
  deviceId?: string;
  /** The selected device's platform: it decides which app ID (Android package or iOS bundle ID) is under test. */
  devicePlatform?: DevicePlatform;
  /** For heal mode: the script + failing run. */
  scriptId?: string;
  runId?: string;
  /** 'web': a mobile project tested on its web URLs only, without a device. */
  target?: 'web';
  /** How many test cases to write (Standard when the user did not say). */
  depth?: TestDepth;
  /** A team run: this agent is its lead, or the member for one surface. */
  team?: TeamPrompt;
  /** "What MobPilot remembers": the user's rules, facts and the last sessions, from MobPilot's memory (already sized). */
  memory?: string;
}

/** A surface of a team run: a web portal (tab key) or the phone ("app"). */
export interface TeamSurfaceInfo { key: string; name: string; url?: string }

/** What an agent of a team run is told about the run. */
export interface TeamPrompt {
  role: 'lead' | 'member';
  /** Every surface of the run. */
  surfaces: TeamSurfaceInfo[];
  /** A member's own surface key. */
  mine?: string;
  /** The modules the lead gave this member. */
  modules?: string[];
  /** What the lead told every member: the approved plan, the user's answers. */
  shared?: string;
  /** The lead's note for this member. */
  brief?: string;
}

/** The lead's brief per mode: it plans and follows; the members do the testing. */
const LEAD_BRIEF: Partial<Record<SessionMode, string>> = {
  kickoff:
    'Read every attached document. With release notes, the scope is the listed changes: one group of cases per item, and say which surface each item is on. ' +
    'Ask me your questions once (ask_user), including the sign-ins and test data every portal and role needs. Break the scope into modules, ' +
    'each on one surface, choose the test cases and propose all their titles with propose_test_cases, with the flows that cross surfaces ' +
    '(which side acts, which side checks) in its note. After approval call start_team: one member per surface with its modules and a short ' +
    'brief, and in `shared` the cross-surface flows and my answers (members see the approved titles of their modules themselves).',
  explore:
    'Read get_context and the existing test cases, split the work by surface (the modules each surface has) and call start_team right away, ' +
    'with the flows that cross surfaces in `shared`.',
  security:
    'Read get_context, split the security checks by surface (sign-in and sessions, roles, data, input, headers…) and call start_team right away. ' +
    'Checks across roles go to the surface that acts, with a hand-off to the one that verifies.',
  generate:
    'Read the test cases (get_test_cases), split them by surface (the module or portal each case runs on) and call start_team right away: ' +
    'each member writes and runs the scripts for its own cases.',
};

/** A member's brief per mode: its share of the run, on its own surface. */
const MEMBER_BRIEF: Partial<Record<SessionMode, string>> = {
  kickoff:
    'Write the approved test cases of your modules (casesToWrite in get_context; the test-case-writer section; set portal on every case), ' +
    'save them, then test them, record each result and report bugs.',
  explore:
    'Walk through your modules on your surface, propose the titles of the test cases worth having with propose_test_cases, write the ones ' +
    'I approve (set portal on every case), then test them, record each result and report bugs.',
  security:
    'Run the security checks for your surface (the security-tester section), save them as Security test cases with their results, ' +
    'and report a bug only with proof seen twice.',
  generate:
    'Write and run automation scripts for the test cases of your modules on your surface (get_test_cases), and record the results.',
  regression:
    'REGRESSION PASS, your share: next_regression_batch gives you only your surface\'s bugs, scripts and cases. Work through them as the ' +
    'retest-and-regression section says, recording every result, until it says your share is complete.',
  retest:
    'RETEST BUGS, your share: get_bugs lists only the bugs on your surface. Retest each as the retest-and-regression section says and record it with record_retest.',
};

const surfaceText = (s: TeamSurfaceInfo): string => `${s.key} = ${s.name}${s.url ? ` ${s.url}` : ''}`;

const MODE_BRIEF: Record<SessionMode, string> = {
  kickoff:
    'KICKOFF. Read every attached document, then ask me what you need in one round (ask_user): clarifying questions, and the sign-ins ' +
    'and test data the tests need. Break the scope of work into modules (features), choose the test cases at the depth above ' +
    '(test-case-writer, "How many test cases") and propose their titles with propose_test_cases: the one plan I approve. ' +
    'Then write the approved cases module by module, save them, and continue into testing and automation unless I say otherwise.',
  explore:
    'EXPLORE & GENERATE. Walk through the target module by module, then propose the titles of the test cases worth having ' +
    '(test-case-writer, "How many test cases") with propose_test_cases. Write and test the ones I approve, then generate and run ' +
    'automation scripts. Report bugs as you find them. Ask me when scope or data is unclear.',
  generate:
    'GENERATE SCRIPTS. Use the existing test cases (see get_context) to write and run automation scripts. ' +
    'Ask before covering anything not in the test cases.',
  heal:
    'HEAL. A script run failed. Diagnose each failure, propose fixes with request_approval, apply them and re-run. ' +
    'Report real product bugs instead of weakening assertions.',
  chat:
    'Help me with my request. Use the MobPilot tools to act; ask me when something is ambiguous.',
  testcases:
    'GENERATE TEST CASES FROM THE DOCUMENTS. I only want test cases now: do not test, run scripts, use a device or ' +
    'report bugs. Read every attached document in full. Break the scope into modules (features), choose the test cases at the depth ' +
    'above (test-case-writer, "How many test cases") and propose their titles with propose_test_cases. Write the ones I approve ' +
    'module by module and save each module as you finish it. ' +
    'If test cases already exist, read them with get_test_cases and propose only what is missing (no duplicates). ' +
    'Ask me (ask_user) only when the documents contradict each other or something blocks you. ' +
    'Finish with a per-module table (cases per module, and total) and what you left out.',
  insights:
    'PRODUCT INSIGHTS REVIEW. Read the product-insights section of the MobPilot guide first and follow it instead of ' +
    'the QA workflow: no test cases, scripts or bug reports. Explore the product as its real users would and as a critical, ' +
    'product-minded reviewer; find what to improve in the existing experience and which new features would be worth adding. ' +
    'Save every finding with save_insights and keep the report up to date with save_insight_report. Evidence first: ' +
    'screenshots of what you saw, nothing invented. Finish with a short summary in the chat.',
  security:
    'SECURITY TESTING. Follow the security-tester section and the Security section of the QA playbook. ' +
    'Test the running app and its web side: login and sessions, ' +
    'access between roles and users, data in screens and logs, input handling, the APK build audit, permissions, HTTPS, ' +
    'cookies and headers. Test accounts and dummy data only, nothing destructive. Post your plan in the chat first. ' +
    'Save the checks as Security test cases, record each result, and report a bug only with proof seen twice; ' +
    'list anything unproven as a candidate. Finish with a table: check, result.',
  retest:
    'RETEST BUGS. The developers say the bugs below are fixed. Read the retest-and-regression section of the MobPilot guide ' +
    'first and follow it. Retest only these bugs: do not explore, write test cases or scripts, or retest other bugs. ' +
    'For each one: get_bugs, look at its original screenshot, reproduce its preconditions and data, follow its steps ' +
    'exactly as reported, and record the outcome with record_retest (fixed, still failing or blocked) while the screen ' +
    'shows it. A new problem found on the way is a new bug (report_bug). Finish with a table: bug (its title, not its id), result, attempts, note.',
  regression:
    'REGRESSION PASS. Read the retest-and-regression section of the MobPilot guide first and follow it. Re-run what ' +
    'exists: call next_regression_batch and work through what it gives you (open bugs first, then automation scripts, ' +
    'then the test cases exactly as written, Critical first), recording every result, until it says the pass is ' +
    'complete. Do not explore or write new test cases. Post a progress line after each module. Finish with a table ' +
    'per module (passed, failed, blocked, not run), the regressions, and the bugs fixed, still failing and new.',
  regenerate:
    'REGENERATE TEST CASES. The old test cases in scope (below) were deleted when I clicked Regenerate. Choose a ' +
    'new set from the current documents, project instructions and app (follow "Regenerating test cases" in the ' +
    'test-case-writer section), propose its titles with propose_test_cases and write the ones I approve. Save every case without a code, so they are numbered from 001 again. ' +
    'Do not run tests, record results or set a status. Ask me when the documents and the app disagree. ' +
    'Finish with a short summary: how many cases per module, and anything you could not cover.',
  cleanup:
    'CLEAN UP TEST CASES. This project has more test cases than it needs. Follow "Cleaning up test cases" in the test-case-writer ' +
    'section: read every case, pick the ones to merge or remove (keep what the depth above needs), and propose them once with ' +
    'propose_cleanup. Nothing is removed before I approve it. Do not write new cases, run tests, use a device or report bugs. ' +
    'Finish with a table per module: cases before and after.',
};

/** The modes that choose test cases: there the depth the user picked applies. */
const WRITES_CASES = new Set<SessionMode>(['kickoff', 'explore', 'testcases', 'regenerate', 'cleanup']);

/** Keeps the opening prompt compact; long project texts stay fully available via get_context. */
function clip(text: string, max: number, rest: string): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}… (truncated — ${rest})`;
}

/** The app under test, for the device's platform; both app IDs when no device is selected yet. */
function mobileApp(p: Project, platform?: DevicePlatform): string {
  if (platform === 'ios') return `iPhone app ${p.iosBundleId ?? '(iOS bundle ID not set — ask me)'}`;
  if (platform === 'android') return `Android app ${p.appPackage ?? '(Android package not set — ask me)'}`;
  const ids = [p.appPackage && `Android ${p.appPackage}`, p.iosBundleId && `iOS ${p.iosBundleId}`].filter(Boolean);
  return ids.length ? `Mobile app (${ids.join(', ')})` : 'Mobile app (app ID not set — ask me)';
}

/** The mode line of a team run's lead or member. */
function teamBrief(mode: SessionMode, team: TeamPrompt, mine: string, others: string[]): string {
  const head = 'Read the team-runs section of the MobPilot guide first and follow it.';
  if (team.role === 'lead') {
    return `**Mode:** TEAM RUN, LEAD (${mode}). ${head} ${LEAD_BRIEF[mode] ?? MODE_BRIEF[mode]} `
      + 'Then call wait_for_team until every agent has finished; restart one that stopped with an error (restart_member) or tell me why not. '
      + 'Finish with one table per surface: cases written, passed, failed, blocked, bugs and hand-offs.';
  }
  return `**Mode:** TEAM RUN, ${mine.toUpperCase()} AGENT (${mode}). ${head} You test ${mine} only; ${others.length ? `${others.join(', ')} ${others.length === 1 ? 'is' : 'are'} tested by your teammates at the same time` : 'no teammates yet'}. `
    + `${MEMBER_BRIEF[mode] ?? MODE_BRIEF[mode]} `
    + 'For a check that needs another surface, do your side, then send_handoff with the exact data (ids, names, test-account emails; never passwords). '
    + 'Call get_handoffs after each case and answer what your teammates sent you before you start the next module. '
    + 'Ask me only about your own surface. Finish with a table per module (passed, failed, blocked) and the hand-offs.';
}

/** The first user message of a session: compact context + the mode brief + the goal. */
export function buildRunPrompt(c: PromptContext): string {
  const p = c.project;
  const urls = projectUrls(p);
  // One browser tab per project URL, named by key so the agent can switch to it.
  const tabs = projectWebTabs(p);
  const urlList = tabs.length > 1 ? `web tabs ${tabs.map((t) => `${t.key} = ${t.name} ${t.url}`).join('; ')}` : urls.map((u) => `${projectUrlName(u)} ${u.url}`).join('; ');
  const switchTabs = tabs.length > 1 ? '; each URL keeps its own browser tab: pass tab:"<key>" to a web tool to switch, it stays signed in and on its page' : '';
  // Retests and regression passes re-check what exists: they never write cases.
  const rechecks = c.mode === 'retest' || c.mode === 'regression';
  const target = p.platform === 'android' && c.target === 'web'
    ? `WEB ONLY this session (no device): ${urlList || '(no web URL set — ask me)'}${switchTabs ? ` (${switchTabs.slice(2)})` : ''}. Test these with the web_* tools; `
      + `do not use the device tools and do not ask me to connect a device. The app (${appIds(p).join(', ')}) is the same product on the same backend: `
      + (rechecks ? 'note in your summary what still needs checking in the app.' : 'write web cases (module by module, as usual) and note in your summary which checks also need the app later.')
    : p.platform === 'android'
    ? `${mobileApp(p, c.deviceId ? c.devicePlatform ?? 'android' : undefined)}${c.deviceId ? ` on ${c.devicePlatform === 'ios' ? 'iPhone' : 'device'} ${c.deviceId}` : ' (no device selected — ask me to connect one)'}`
      + (c.deviceId && c.devicePlatform === 'ios' ? ' (an iPhone: read the iphone-testing section of the MobPilot guide before acting)' : '')
      + (urls.length ? ` + web: ${urlList} (same backend — test the app and the web side together; see "App + web panel" in the mobpilot-qa-workflow section${switchTabs})` : '')
    : tabs.length > 1
    ? `Website, ${urlList} (the browser opens ${tabs[0]!.key} first${switchTabs})`
    : `Website ${p.startUrl ?? '(URL not set — ask me)'}`;
  const team = c.team;
  const mine = team?.surfaces.find((s) => s.key === team.mine);
  const others = team ? team.surfaces.filter((s) => s.key !== team.mine) : [];
  const teamTarget = !team ? undefined
    : team.role === 'lead'
      ? `Lead of a team run on ${team.surfaces.map(surfaceText).join('; ')}. You plan the work and follow the agents; you never drive a device or a browser (you have no tools for it).`
      : `${mine?.key === 'app' ? `${mobileApp(p, c.devicePlatform)}${c.deviceId ? ` on device ${c.deviceId}` : ''}` : mine ? `${mine.name} only: ${mine.key} = ${mine.url ?? ''} (its own browser and sign-in)` : 'your surface'}. `
        + `Teammates test at the same time: ${others.map((o) => o.name).join(', ') || 'none'}. A check that needs their surface goes to them with send_handoff.`;
  const docs = c.docs.length
    ? c.docs.map((d) => `- ${d.name} (${d.kind}) → ${d.textPath ?? d.path}`).join('\n')
    : '- none attached';
  const lines = [
    `# MobPilot session — ${p.name}`,
    '',
    `- Target: ${teamTarget ?? target}`,
    `- Environment: ${p.env} · Module code: ${p.module || 'GEN'}`,
    WRITES_CASES.has(c.mode) ? `- Depth: ${TEST_DEPTH_LABEL[c.depth ?? DEFAULT_DEPTH]}. ${TEST_DEPTH_HINT[c.depth ?? DEFAULT_DEPTH]} A guide, not a limit: every requirement still gets a case.` : '',
    p.description ? `- About: ${clip(p.description, 3000, 'the full project description is in get_context')}` : '',
    '- Documents:',
    docs,
    '',
    team ? teamBrief(c.mode, team, mine?.name ?? 'your surface', others.map((o) => o.name)) : `**Mode:** ${MODE_BRIEF[c.mode]}`,
    team?.role === 'member' && team.modules?.length ? `\n## Your modules\n${team.modules.join(', ')}` : '',
    team?.shared?.trim() ? `\n## From the lead (the run's plan)\n${clip(team.shared.trim(), 12_000, 'ask the lead through your summary if you need more')}` : '',
    team?.brief?.trim() ? `\n## The lead's note for you\n${clip(team.brief.trim(), 4_000, 'the rest is in the plan above')}` : '',
    c.scriptId ? `\nScript: ${c.scriptId}${c.runId ? ` · failing run: ${c.runId}` : ''}` : '',
    p.agentInstructions.trim() ? `\n## Project instructions\n${clip(p.agentInstructions.trim(), 12_000, 'the rest is in get_context → project.agentInstructions — read it before acting')}` : '',
    c.memory?.trim() ? `\n${clip(c.memory.trim(), 10_000, 'search the rest with recall')}` : '',
    c.goal.trim() ? `\n## My request\n${c.goal.trim()}` : '',
    '',
    'Start by reading the mobpilot-qa-workflow section of the MobPilot guide (offset and limit in the guide index) and calling get_context.',
  ];
  return lines.filter((l) => l !== '').join('\n').replace(/\n- Documents:\n/, '\n- Documents:\n');
}
