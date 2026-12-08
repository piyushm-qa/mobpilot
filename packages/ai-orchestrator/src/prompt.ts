import { appIds, projectUrlName, projectUrls, type DevicePlatform, type Project, type ProjectDoc, type SessionMode } from '@mobpilot/shared';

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
}

const MODE_BRIEF: Record<SessionMode, string> = {
  kickoff:
    'KICKOFF. Read every attached document, then ask me the clarifying questions you need (ask_user). ' +
    'Break the scope of work into modules (features) and propose the module map with a coverage plan per module ' +
    '(request_approval). After approval, write complete test cases module by module (positive, negative, boundary, ' +
    'edge, UI, content/spelling, usability, security, accessibility…; no case limit), save them, ' +
    'and continue into testing and automation unless I say otherwise.',
  explore:
    'EXPLORE & GENERATE. Explore the target module by module, record complete test cases for what you find ' +
    '(every category in the test-case-writer section), then generate and run automation scripts and report bugs. ' +
    'Ask me when scope or data is unclear.',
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
    'report bugs, and do not ask me to approve a plan. Read every attached document in full. Break the scope into ' +
    'modules (features), post the module map in the chat, then write complete test cases module by module following ' +
    'the test-case-writer section (every category that applies, no case limit) and save each module as you finish it. ' +
    'If test cases already exist, read them with get_test_cases and add only what is missing (no duplicates). ' +
    'Ask me (ask_user) only when the documents contradict each other or something blocks you. ' +
    'Finish with a per-module table: cases per category and total.',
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
    'REGENERATE TEST CASES. The old test cases in scope (below) were deleted when I clicked Regenerate. Write a complete ' +
    'new set from the current documents, project instructions and app (follow "Regenerating test cases" in the ' +
    'test-case-writer section). Save every case without a code, so they are numbered from 001 again. ' +
    'Do not run tests, record results or set a status. Ask me when the documents and the app disagree. ' +
    'Finish with a short summary: how many cases per module, and anything you could not cover.',
};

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

/** The first user message of a session: compact context + the mode brief + the goal. */
export function buildRunPrompt(c: PromptContext): string {
  const p = c.project;
  const urls = projectUrls(p);
  const urlList = urls.map((u) => `${projectUrlName(u)} ${u.url}`).join('; ');
  // Retests and regression passes re-check what exists: they never write cases.
  const rechecks = c.mode === 'retest' || c.mode === 'regression';
  const target = p.platform === 'android' && c.target === 'web'
    ? `WEB ONLY this session (no device): ${urlList || '(no web URL set — ask me)'}. Test these with the web_* tools; `
      + `do not use the device tools and do not ask me to connect a device. The app (${appIds(p).join(', ')}) is the same product on the same backend: `
      + (rechecks ? 'note in your summary what still needs checking in the app.' : 'write web cases (module by module, as usual) and note in your summary which checks also need the app later.')
    : p.platform === 'android'
    ? `${mobileApp(p, c.deviceId ? c.devicePlatform ?? 'android' : undefined)}${c.deviceId ? ` on ${c.devicePlatform === 'ios' ? 'iPhone' : 'device'} ${c.deviceId}` : ' (no device selected — ask me to connect one)'}`
      + (c.deviceId && c.devicePlatform === 'ios' ? ' (an iPhone: read the iphone-testing section of the MobPilot guide before acting)' : '')
      + (urls.length ? ` + web: ${urlList} (same backend — test the app and the web side together; see "App + web panel" in the mobpilot-qa-workflow section; the browser opens the first URL, web_goto opens the others)` : '')
    : `Website ${p.startUrl ?? '(URL not set — ask me)'}${urls.length > 1 ? ` (other URLs: ${urls.slice(1).map((u) => `${projectUrlName(u)} ${u.url}`).join('; ')})` : ''}`;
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
    'Start by reading the mobpilot-qa-workflow section of the MobPilot guide (offset and limit in CLAUDE.md) and calling get_context.',
  ];
  return lines.filter((l) => l !== '').join('\n').replace(/\n- Documents:\n/, '\n- Documents:\n');
}
