import { projectUrlName, projectUrls, type Project, type ProjectDoc, type SessionMode } from '@mobpilot/shared';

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
  /** 'web': an Android project tested on its web URLs only, without a device. */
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
    '(every category in the test-case-writer skill), then generate and run automation scripts and report bugs. ' +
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
    'the test-case-writer skill (every category that applies, no case limit) and save each module as you finish it. ' +
    'If test cases already exist, read them with get_test_cases and add only what is missing (no duplicates). ' +
    'Ask me (ask_user) only when the documents contradict each other or something blocks you. ' +
    'Finish with a per-module table: cases per category and total.',
  security:
    'SECURITY TESTING. Follow the security-tester skill and load the security-audit skill in guidance mode (its ' +
    'checklists only: no audit files, no scripts of its own). Test the running app and its web side: login and sessions, ' +
    'access between roles and users, data in screens and logs, input handling, the APK build audit, permissions, HTTPS, ' +
    'cookies and headers. Test accounts and dummy data only, nothing destructive. Post your plan in the chat first. ' +
    'Save the checks as Security test cases, record each result, and report a bug only with proof seen twice; ' +
    'list anything unproven as a candidate. Finish with a table: check, result.',
  regenerate:
    'REGENERATE TEST CASES. Rewrite the existing test cases named below so they match the current documents, ' +
    'project instructions and app (follow "Regenerating test cases" in the test-case-writer skill). Read them in full with ' +
    'get_test_cases. Keep each case\'s code: to change one, save it again with the same code; add missing cases without a code. ' +
    'Do not run tests, record results, set a status or delete anything. For cases that no longer apply, call ' +
    'suggest_test_case_removal with a reason; I decide. Ask me when the documents and the app disagree. ' +
    'Finish with a short summary: updated, added, suggested for removal, unchanged.',
};

/** Keeps the opening prompt compact; long project texts stay fully available via get_context. */
function clip(text: string, max: number, rest: string): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}… (truncated — ${rest})`;
}

/** The first user message of a session: compact context + the mode brief + the goal. */
export function buildRunPrompt(c: PromptContext): string {
  const p = c.project;
  const urls = projectUrls(p);
  const urlList = urls.map((u) => `${projectUrlName(u)} ${u.url}`).join('; ');
  const target = p.platform === 'android' && c.target === 'web'
    ? `WEB ONLY this session (no Android device): ${urlList || '(no web URL set — ask me)'}. Test these with the web_* tools; `
      + `do not use the Android tools and do not ask me to connect a device. The Android app ${p.appPackage ?? ''} is the same product on the same backend: `
      + 'write web cases (module by module, as usual) and note in your summary which checks also need the app later.'
    : p.platform === 'android'
    ? `Android app ${p.appPackage ?? '(package not set — ask me)'}${c.deviceId ? ` on device ${c.deviceId}` : ' (no device selected — ask me to connect one)'}`
      + (urls.length ? ` + web: ${urlList} (same backend — test the app and the web side together; see "App + web panel" in the workflow skill; the browser opens the first URL, web_goto opens the others)` : '')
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
    'Start by loading the mobpilot-qa-workflow skill and calling get_context.',
  ];
  return lines.filter((l) => l !== '').join('\n').replace(/\n- Documents:\n/, '\n- Documents:\n');
}
