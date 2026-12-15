import type { TestCase } from './index';

// ─── Why a test case is blocked ─────────────────────────────────────────────

/** What stopped a case from being run. "bug": a reported bug stands in the way; "question": waiting for an answer. */
export type BlockedReason = 'bug' | 'sign-in' | 'data' | 'environment' | 'not-in-build' | 'question';
export const BLOCKED_REASONS: BlockedReason[] = ['bug', 'sign-in', 'data', 'environment', 'not-in-build', 'question'];
export const BLOCKED_REASON_LABEL: Record<BlockedReason, string> = {
  bug: 'Stopped by a bug',
  'sign-in': 'Sign-in needed',
  data: 'Test data needed',
  environment: 'Device, browser or server problem',
  'not-in-build': 'Not in this build',
  question: 'Waiting for an answer',
};

/** Blocked cases counted by reason, most first. Cases blocked before reasons existed have none. */
export function blockedCounts(cases: Pick<TestCase, 'status' | 'blockedReason'>[]): { reason?: BlockedReason; count: number }[] {
  const by = new Map<BlockedReason | undefined, number>();
  for (const c of cases) if (c.status === 'blocked') by.set(c.blockedReason, (by.get(c.blockedReason) ?? 0) + 1);
  return [...by].map(([reason, count]) => ({ ...(reason ? { reason } : {}), count }))
    .sort((a, b) => Number(!a.reason) - Number(!b.reason) || b.count - a.count);
}

// ─── Setup problems vs problems of the product ──────────────────────────────

/** Wrong in the agent's own tools: never a problem of the product, wherever the text comes from. */
const TOOL_PATTERNS: RegExp[] = [
  /JAVA_HOME|ANDROID_HOME|ANDROID_SDK_ROOT/, /spec failed to load|registered no tests|no tests found/i,
  /browserType\.launch|Executable doesn't exist|playwright install/i, /mcp server|mobpilot (api|token)/i, /run timed out/i,
  // The agent's own refs: an old or unknown ref is the agent's mistake, like a wrong locator.
  /Unknown ref:|from a document that is no longer loaded|screen may have changed since get_ui_tree|No screen read yet/i,
];

/** A failed script run: what the runner printed, so any tooling word in it counts. */
const RUNNER_PATTERNS: RegExp[] = [
  ...TOOL_PATTERNS,
  /appium/i, /uiautomator2?/i, /\badb\b/i, /webdriver(io)?\b.*(session|connect)/i, /session not created/i,
  /could not (start|create|find) .*session/i, /ECONNREFUSED|ECONNRESET|EADDRINUSE|ENOENT|ETIMEDOUT/,
  /device (is )?(offline|not found|unauthorized|disconnected)/i, /no (android )?device/i, /instrumentation/i, /\bsdk\b.*not found/i,
  /compile error|SyntaxError|TypeError: .* is not a function|ReferenceError|Cannot find module/i,
  /claude cli|not logged in/i, /harness/i, /socket hang up/i, /agent-device|agent-browser|SESSION_NOT_FOUND/i,
];

const BROKEN = '(?:error|fail\\w*|crash\\w*|could not|cannot|can\'t|did not|not (?:running|installed|found|start\\w*)|unavailable|timed? ?out|disconnected)';

/**
 * Something the agent wrote about what it saw. A tester's own words often name the same things ("the app says not
 * logged in", "with the device offline, Save does nothing", "the page shows TypeError"), so here the text has to say
 * that a tool broke: a word that merely sounds like tooling must not turn a real bug into a blocked case.
 */
const ENVIRONMENT_PATTERNS: RegExp[] = [
  ...TOOL_PATTERNS,
  new RegExp(`\\b(?:appium|uiautomator2?|webdriver(?:io|agent)?|agent-device|agent-browser)\\b(?! scripts?)[^\\n.]{0,40}\\b${BROKEN}`, 'i'),
  /\bcould not (?:start|create|find) (?:an? |the )?(?:new )?(?:appium|webdriver|uiautomator2?|browser|automation) session/i,
  /\badb(?:\.exe)?(?::| server| daemon)|\badb (?:command )?(?:failed|error|is not)/i,
  /\berror: (?:no devices|device (?:offline|unauthorized|'|not found|still))/i,
  /\bno (?:android )?(?:device|phone|iphone|emulator)s? (?:is |are |was )?(?:connected|attached|selected|ready)\b/i,
  /\b(?:test device|phone|iphone|emulator|usb cable) (?:is |was |got |has )?(?:been )?(?:unplugged|disconnected|unauthorized)\b/i,
  /SessionNotCreated|session not created(?: exception|:)/i, /\bspawn \S+ ENOENT\b|EADDRINUSE/,
  /(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT)[^\n]{0,30}(?:127\.0\.0\.1|localhost)/i,
  /\binstrumentation (?:process|run|test)\b/i, /\bcompile error\b/i, /\bandroid sdk\b[^\n.]{0,40}not found/i,
  /\bclaude (?:cli|code)\b[^\n.]{0,60}\b(?:not (?:found|logged in|installed)|error|fail\w*)/i, /\btest harness\b/i,
  // Codex running the agent (its own wording and MobPilot's), never an app that happens to be called Codex.
  /\bcodex (?:cli|app-server)\b[^\n.]{0,60}\b(?:not (?:found|signed in|installed)|error|fail\w*)/i,
  /\bCodex (?:not found \(|is not signed in\b)/, /\bcodex\b[^\n]{0,60}\bhit your usage limit\b/i,
  // No account free to run the agent: MobPilot's words (Settings → Agent accounts), and Claude Code's own.
  /\b(?:every|no) (?:claude code|codex) account\b/i, /\b(?:claude code|codex) account is signed out\b/i, /\bYou've hit your [\w -]{0,30}limit · resets\b/,
];

/**
 * True when what the agent reports is a problem of its tools or setup (Appium, adb, the device connection, its own
 * refs), not of the app under test. It must never become a bug or a failed case.
 */
export const isEnvironmentError = (text: string | undefined | null): boolean => !!text && ENVIRONMENT_PATTERNS.some((re) => re.test(text));

/** The same for the output of an automation script run, where any tooling word means the run broke. */
export const isRunnerError = (text: string | undefined | null): boolean => !!text && RUNNER_PATTERNS.some((re) => re.test(text));
