/**
 * Testing lessons from the QA team. Each one came from a real review of the agent's work and applies
 * to every session: they go into the agent workspace's CLAUDE.md, which Claude Code always loads.
 *
 * Add new lessons at the end, and copy each one into docs/QA_LEARNINGS.md (the readable list the team
 * maintains): a test checks that both lists match.
 */
export interface QaLearning {
  id: string;
  /** Date the team gave it (YYYY-MM-DD). */
  added: string;
  area: 'Test cases' | 'UI' | 'Content' | 'Android' | 'iPhone' | 'App + web' | 'Security' | 'Bugs' | 'Product insights' | 'Forms' | 'Refs' | 'Performance' | 'Team runs';
  /** What to do, written as an instruction to the agent. */
  rule: string;
}

export const QA_LEARNINGS: QaLearning[] = [
  {
    id: 'L001', added: '2026-11-19', area: 'Test cases',
    rule: 'Split the scope of work into modules (features) first, then choose the test cases by risk, at the depth the user picked (Standard is about 5 to 10 per module): a separate case only when the rule or the expected result differs, every requirement with at least one, and nothing for features the scope does not have or that cannot be run here. Positive, negative, boundary, edge, UI, security and the rest are a checklist to think with, never a quota. The user approves the titles (propose_test_cases) before you write the cases.',
  },
  {
    id: 'L002', added: '2026-11-19', area: 'Content',
    rule: 'Check the small "silly" things on every screen you test: spelling, grammar, capitalisation, labels, placeholders, button text and exact error messages. Report what is wrong as a bug; do not write a test case per label or screen for it.',
  },
  {
    id: 'L003', added: '2026-11-19', area: 'Android',
    rule: 'Long press every button, card, row and icon: a shadow, outline or ripple left around the element, or a wrong pressed colour, is a UI bug.',
  },
  {
    id: 'L004', added: '2026-11-19', area: 'Android',
    rule: 'Test every runtime permission the app asks for (camera, location, photos, notifications…) both allowed and denied, including "deny" and "don\'t ask again": two test cases per permission, not more.',
  },
  {
    id: 'L005', added: '2026-11-20', area: 'App + web',
    rule: 'When the product has an Android app and a web side, write the app cases and the web cases as separate modules with their own steps (tap in the app, click in the browser); only parity and cross-surface cases cover both.',
  },
  {
    id: 'L006', added: '2026-11-20', area: 'UI',
    rule: 'Read every word on every screenshot: a placeholder, label, dropdown value or button cut off with "…" or clipped (e.g. "Sel…" instead of "Select unit") is a UI bug. Check error states, long values, French and small screens too.',
  },
  {
    id: 'L007', added: '2026-11-20', area: 'Security',
    rule: 'Cover security where it matters with the security-tester section and the Security section of the QA playbook: login and sessions, access between roles and users, data in screens and logs, input handling, the APK and HTTPS. A few cases per product for each of these, not the same ones again in every module. File a security bug only with proof seen twice; list anything unproven as a candidate.',
  },
  {
    id: 'L008', added: '2026-11-23', area: 'Bugs',
    rule: 'A 429 or "Too many requests" during normal testing is an environment block, not an app bug: stop sending requests, do not retry in a loop or try to get around the limit, mark the case blocked (reason environment) with the request and the wait time, and tell the user. Log in once per role and avoid needless reloads so the limits are not hit. The app showing no message, a wrong message or a crash when it is blocked is still a bug.',
  },
  {
    id: 'L009', added: '2026-11-24', area: 'Bugs',
    rule: 'Before reporting a filter, search or sort bug, check the data first: note which values the records really have and how many (e.g. every produce item is Grade A), then compare the result with that data. An empty list for a value no record has (Grade B or C when all are Grade A) is correct, and so is "All" bringing every record back. Report a bug only when matching records are missing, non-matching records are shown, the count is wrong, or the filter cannot be changed or cleared; repeat the step once to rule out a missed tap, and write the data you checked in the bug.',
  },
  {
    id: 'L010', added: '2026-11-26', area: 'Test cases',
    rule: 'Trace every test case to the scope of work: sowRef with the exact section (e.g. "§4.2.1 Step 2"), role, submodule and basis. Basis is sow when the documents state the behaviour, recommendation for an extra QA check they do not state, and clarification when a value or behaviour is not settled: then put the question for the PM/BA in notes and never invent a pass/fail value (e.g. "within 10 seconds", "negatives are blocked"). Expected results are observable, never "works properly" or "record the behaviour". End with the list of clarifications.',
  },
  {
    id: 'L011', added: '2026-11-26', area: 'Test cases',
    rule: 'When the scope covers a mobile app and a website, write separate mobile (platform app) and web modules even in a web project, and set the platform from the steps: tap, install, permission and push cases are app. When the scope has phases, give each case the earliest phase in which everything it needs exists (release when phases ship together, e.g. "Phase 3+4") and split a case that mixes phases; menu and navigation cases list only what that phase and role have. A system actor such as an AI recommendation engine gets its own module.',
  },
  {
    id: 'L012', added: '2026-11-26', area: 'Product insights',
    rule: 'Product insights reviews go component by component, top to bottom on every page in scope (header, hero, each section, forms, footer): capture each with web_component, judge it as its users and as a senior product designer, and never finish after a quick skim. Every suggestion names its component and gets a NOW picture of that component and an AFTER picture of the expected design drawn with render_concept (the product\'s real text, fonts, colours and images), plus the proposed layout written top to bottom. Check the picture and redraw it when text is cut, overlaps or does not match the layout.',
  },
  {
    id: 'L013', added: '2026-12-01', area: 'Forms',
    rule: 'After a form is submitted successfully (sign-up, sign-in, checkout, contact), check the screenshot, not only the DOM: the form should close and a success state should replace it, telling the user what happens next (for example "open the email and click the link, then sign in") with a button to the next step. A success message shown under a form that is still on screen is a UI bug, even when the element has the hidden attribute or the success text exists.',
  },  {
    id: 'L014', added: '2026-12-03', area: 'Security',
    rule: 'Test every upload field (documents, images, avatars, imports) as an attacker would. Try a script or program disguised as a document: .php, .jsp, .aspx, .js, .html, .svg with a script inside, .exe, .sh or .bat, double extensions (report.pdf.php), upper-case extensions (.PhP), a faked file type, an oversized file and a file name with ../ in it. The upload must be refused by what the file really contains, not only by its name. Nothing uploaded may ever run: open the link of each stored file, logged in and logged out. It must download, or show as a plain image, from separate storage (Content-Disposition: attachment, a safe Content-Type, X-Content-Type-Options: nosniff). It must never execute or open as a page on the product site itself, and another user must not be able to read it. Use only a harmless test file that prints a unique marker, never a real attack: a file that runs could create users or take over the system, so a marker that executes, or an uploaded page that runs its script, is a Critical [Security] bug, with proof. Keep it to a few cases for the uploader: the files go in the test data, and an uploader used on several screens is tested once.',
  },
  {
    id: 'L015', added: '2026-12-07', area: 'Bugs',
    rule: 'Retest a fixed bug exactly as it was reported: same role, account, test data, platform and preconditions, the same steps from a clean start, and look at the original screenshot first. If the bug needed particular data or a state, set it up again first. Repeat it (twice for Always, three times for Once, five times for Intermittent) and close it as fixed only when the expected result shows every time and the original problem is gone, with the screen showing it when you record the retest. A partial fix is still failing: say what changed and what did not. When you cannot reach the steps or set up the data (login, data, device, environment, a 429) the retest is blocked, never fixed. A different defect found on the way is a new bug; never report the retested bug again.',
  },
  {
    id: 'L016', added: '2026-12-07', area: 'Test cases',
    rule: 'A regression pass re-runs what exists, it does not explore: retest the open bugs first, then run every automation script, then execute every case in scope exactly as written, Critical first, and record a result for each one. A case that passed before and fails now is a regression: check the open bugs, then report it and say it passed before. A case its script failed is checked by hand before it counts as a bug. A case the documents changed on purpose is outdated, not a bug: mark it blocked with the reason. Never skip a case or mark it passed without seeing the expected result; anything you did not run stays not run in the report.',
  },
  {
    id: 'L017', added: '2026-12-08', area: 'iPhone',
    rule: 'On an iPhone, read the iphone-testing section of the MobPilot guide before acting. Permission requests and system alerts are drawn outside the app: after any step that can ask for a permission, and whenever a tap does nothing, check for a pop-up with handle_alert, and test both answers. iOS asks for each permission once per install, so test the first request and the "Don\'t Allow" path before anything else. There is no Back button: use the app\'s back arrow or the edge swipe. Ask which TestFlight version and build is installed and put it in every bug.',
  },
  {
    id: 'L018', added: '2026-12-08', area: 'Refs',
    rule: 'Act on a ref only from the screen you just read. On Android a ref from get_ui_tree is good until anything acts on the screen (a tap, typing, a key, a swipe, a launch); on the web a ref from web_snapshot is good until the page loads again. Read the screen again after each of those before using a ref, and never retry a ref MobPilot refused. Refs are for driving only: test steps and scripts use real locators (accessibility id, resource id, role and name, label).',
  },
  {
    id: 'L019', added: '2026-12-08', area: 'Performance',
    rule: 'Report performance only with the numbers measure_performance returned, with the screen or page, the action, the device and the driver. On a phone, produce the motion (scroll, animation) just before measuring; on the web, measuring reloads the page, so measure before filling a form. A metric listed as not measured stays not measured: never write it as 0, good or fine, and never judge speed from screenshots. Measure a slow reading again before calling it a bug.',
  },
  {
    id: 'L020', added: '2026-12-09', area: 'App + web',
    rule: 'Each project URL is a portal with its own browser and sign-in. Switch between the web app and the admin panel with tab, not web_goto: both stay signed in and on the page you left, so a cross-surface check (act in one, verify in the other) needs no new sign-in or reload. Report a web bug with the portal it is on.',
  },
  {
    id: 'L021', added: '2026-12-11', area: 'Team runs',
    rule: 'In a team run, test only your own surface (your portal, or the phone). A check that needs another surface goes to its agent with send_handoff after you did your side, with the exact data (ids, names, test-account emails; never passwords). Answer the hand-offs sent to you before starting the next module, and record a cross-surface case as passed only when both sides passed.',
  },
  {
    id: 'L022', added: '2026-12-11', area: 'UI',
    rule: 'Review the layout of every screen the first time you see it (check_layout, then a screenshot): too much white space, uneven gaps, misalignment, cropped text and placeholders, overlap, unequal sizes. A layout defect you can see is a UI bug: report it without waiting for a document, saying how the same thing looks elsewhere in the product, and box the element or the empty area.',
  },
  {
    id: 'L023', added: '2026-12-11', area: 'Bugs',
    rule: 'The same problem in several places (cropped placeholders, a wrong date format, a missing error) is one common bug, not one bug per screen: report it once, then report each other place with sameAs while it is on screen, with a title that fits every place. Keep bugs apart only when one change would not fix both, or when one is in the app and the other on the web.',
  },
  {
    id: 'L024', added: '2026-12-11', area: 'Test cases',
    rule: 'Blocked is the last answer, not the first. Before testing, ask once for everything the tests need (a working sign-in for every role, test data, the device or browser). When something stops a case, first try to put it right. A case you did not try stays pending. When the app itself stops you, the case is failed, with a bug; only the later cases that bug stands in the way of are blocked. Always give the reason (bug, sign-in, data, environment, not in this build, question). After three blocked in a row stop, fix the cause or ask the user, and run those again; try every blocked case once more before you finish.',
  },
  {
    id: 'L025', added: '2026-12-15', area: 'UI',
    rule: 'Check the layout again after each click, not only when a screen first opens. Choosing a card, option, tab or checkbox must change only that control: when the header or menu is cut off at the top, the whole page shifts, or an empty band appears at the bottom, that is a UI bug. Report it with the control you clicked, a screenshot before and after, and whether it stays broken until the page is reloaded.',
  },
];

/** The lessons as a CLAUDE.md section. */
export function learningsSection(list: QaLearning[] = QA_LEARNINGS): string {
  return `## Lessons from the QA team (always apply)
These came from the team's reviews of earlier testing. Apply them in every session, on top of the skills.
${list.map((l) => `- **${l.area}** (${l.id}): ${l.rule}`).join('\n')}
`;
}
