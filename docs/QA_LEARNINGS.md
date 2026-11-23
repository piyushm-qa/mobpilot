# QA learnings for the MobPilot agent

Testing guidance from the QA team, collected from reviews of the agent's work. The agent applies
every rule below in every session: they are part of the instructions it loads at start-up
(`packages/ai-orchestrator/src/learnings.ts` → the agent workspace's `CLAUDE.md`).

## How to add a learning

1. Add it at the end of `QA_LEARNINGS` in `packages/ai-orchestrator/src/learnings.ts`, with the next id.
2. Add the same row to the table below, with the rule text copied exactly.
3. Restart MobPilot. New agent sessions follow it; a session that is already running does not.

`npm test` fails if the two lists differ.

## Learnings

| Id | Added | Area | Rule |
| --- | --- | --- | --- |
| L001 | 2026-11-19 | Test cases | Split the scope of work into modules (features) first, then write every case each module needs: positive, negative, boundary values, edge cases, UI, content, usability, security and accessibility. Never stop at a sample: a real app needs hundreds of cases. |
| L002 | 2026-11-19 | Content | Write the small "silly" cases too: spelling, grammar, capitalisation, labels, placeholders, button text and exact error messages on every screen. |
| L003 | 2026-11-19 | Android | Long press every button, card, row and icon: a shadow, outline or ripple left around the element, or a wrong pressed colour, is a UI bug. |
| L004 | 2026-11-19 | Android | Test every runtime permission the app asks for (camera, location, photos, notifications…) both allowed and denied, including "deny" and "don't ask again". |
| L005 | 2026-11-20 | App + web | When the product has an Android app and a web side, write the app cases and the web cases as separate modules with their own steps (tap in the app, click in the browser); only parity and cross-surface cases cover both. |
| L006 | 2026-11-20 | UI | Read every word on every screenshot: a placeholder, label, dropdown value or button cut off with "…" or clipped (e.g. "Sel…" instead of "Select unit") is a UI bug. Check error states, long values, French and small screens too. |
| L007 | 2026-11-20 | Security | Cover security in every module with the security-tester skill and the security-audit (Cloudflare) skill in guidance mode: login and sessions, access between roles and users, data in screens and logs, input handling, the APK and HTTPS. File a security bug only with proof seen twice; list anything unproven as a candidate. |
| L008 | 2026-11-23 | Bugs | A 429 or "Too many requests" during normal testing is an environment block, not an app bug: stop sending requests, do not retry in a loop or try to get around the limit, mark the case blocked with the request and the wait time, and tell the user. Log in once per role and avoid needless reloads so the limits are not hit. The app showing no message, a wrong message or a crash when it is blocked is still a bug. |
