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
  area: 'Test cases' | 'UI' | 'Content' | 'Android' | 'App + web' | 'Security' | 'Bugs';
  /** What to do, written as an instruction to the agent. */
  rule: string;
}

export const QA_LEARNINGS: QaLearning[] = [
  {
    id: 'L001', added: '2026-11-19', area: 'Test cases',
    rule: 'Split the scope of work into modules (features) first, then write every case each module needs: positive, negative, boundary values, edge cases, UI, content, usability, security and accessibility. Never stop at a sample: a real app needs hundreds of cases.',
  },
  {
    id: 'L002', added: '2026-11-19', area: 'Content',
    rule: 'Write the small "silly" cases too: spelling, grammar, capitalisation, labels, placeholders, button text and exact error messages on every screen.',
  },
  {
    id: 'L003', added: '2026-11-19', area: 'Android',
    rule: 'Long press every button, card, row and icon: a shadow, outline or ripple left around the element, or a wrong pressed colour, is a UI bug.',
  },
  {
    id: 'L004', added: '2026-11-19', area: 'Android',
    rule: 'Test every runtime permission the app asks for (camera, location, photos, notifications…) both allowed and denied, including "deny" and "don\'t ask again".',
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
    rule: 'Cover security in every module with the security-tester skill and the security-audit (Cloudflare) skill in guidance mode: login and sessions, access between roles and users, data in screens and logs, input handling, the APK and HTTPS. File a security bug only with proof seen twice; list anything unproven as a candidate.',
  },
  {
    id: 'L008', added: '2026-11-23', area: 'Bugs',
    rule: 'A 429 or "Too many requests" during normal testing is an environment block, not an app bug: stop sending requests, do not retry in a loop or try to get around the limit, mark the case blocked with the request and the wait time, and tell the user. Log in once per role and avoid needless reloads so the limits are not hit. The app showing no message, a wrong message or a crash when it is blocked is still a bug.',
  },
];

/** The lessons as a CLAUDE.md section. */
export function learningsSection(list: QaLearning[] = QA_LEARNINGS): string {
  return `## Lessons from the QA team (always apply)
These came from the team's reviews of earlier testing. Apply them in every session, on top of the skills.
${list.map((l) => `- **${l.area}** (${l.id}): ${l.rule}`).join('\n')}
`;
}
