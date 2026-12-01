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
| L001 | 2026-11-19 | Test cases | Split the scope of work into modules (features) first, then write the cases each requirement of each module needs: positive, negative, boundary values, edge cases, UI, content, usability, security and accessibility where they apply. Cover every requirement and never stop at a sample, but do not pad: no target count, and no cases for features the scope does not have. |
| L002 | 2026-11-19 | Content | Write the small "silly" cases too: spelling, grammar, capitalisation, labels, placeholders, button text and exact error messages on every screen. |
| L003 | 2026-11-19 | Android | Long press every button, card, row and icon: a shadow, outline or ripple left around the element, or a wrong pressed colour, is a UI bug. |
| L004 | 2026-11-19 | Android | Test every runtime permission the app asks for (camera, location, photos, notifications…) both allowed and denied, including "deny" and "don't ask again". |
| L005 | 2026-11-20 | App + web | When the product has an Android app and a web side, write the app cases and the web cases as separate modules with their own steps (tap in the app, click in the browser); only parity and cross-surface cases cover both. |
| L006 | 2026-11-20 | UI | Read every word on every screenshot: a placeholder, label, dropdown value or button cut off with "…" or clipped (e.g. "Sel…" instead of "Select unit") is a UI bug. Check error states, long values, French and small screens too. |
| L007 | 2026-11-20 | Security | Cover security in every module with the security-tester section and the Security section of the QA playbook: login and sessions, access between roles and users, data in screens and logs, input handling, the APK and HTTPS. File a security bug only with proof seen twice; list anything unproven as a candidate. |
| L008 | 2026-11-23 | Bugs | A 429 or "Too many requests" during normal testing is an environment block, not an app bug: stop sending requests, do not retry in a loop or try to get around the limit, mark the case blocked with the request and the wait time, and tell the user. Log in once per role and avoid needless reloads so the limits are not hit. The app showing no message, a wrong message or a crash when it is blocked is still a bug. |
| L009 | 2026-11-24 | Bugs | Before reporting a filter, search or sort bug, check the data first: note which values the records really have and how many (e.g. every produce item is Grade A), then compare the result with that data. An empty list for a value no record has (Grade B or C when all are Grade A) is correct, and so is "All" bringing every record back. Report a bug only when matching records are missing, non-matching records are shown, the count is wrong, or the filter cannot be changed or cleared; repeat the step once to rule out a missed tap, and write the data you checked in the bug. |
| L010 | 2026-11-26 | Test cases | Trace every test case to the scope of work: sowRef with the exact section (e.g. "§4.2.1 Step 2"), role, submodule and basis. Basis is sow when the documents state the behaviour, recommendation for an extra QA check they do not state, and clarification when a value or behaviour is not settled: then put the question for the PM/BA in notes and never invent a pass/fail value (e.g. "within 10 seconds", "negatives are blocked"). Expected results are observable, never "works properly" or "record the behaviour". End with the list of clarifications. |
| L011 | 2026-11-26 | Test cases | When the scope covers a mobile app and a website, write separate mobile (platform app) and web modules even in a web project, and set the platform from the steps: tap, install, permission and push cases are app. When the scope has phases, give each case the earliest phase in which everything it needs exists (release when phases ship together, e.g. "Phase 3+4") and split a case that mixes phases; menu and navigation cases list only what that phase and role have. A system actor such as an AI recommendation engine gets its own module. |
| L012 | 2026-11-26 | Product insights | Product insights reviews go component by component, top to bottom on every page in scope (header, hero, each section, forms, footer): capture each with web_component, judge it as its users and as a senior product designer, and never finish after a quick skim. Every suggestion names its component and gets a NOW picture of that component and an AFTER picture of the expected design drawn with render_concept (the product's real text, fonts, colours and images), plus the proposed layout written top to bottom. Check the picture and redraw it when text is cut, overlaps or does not match the layout. |
| L013 | 2026-12-01 | Forms | After a form is submitted successfully (sign-up, sign-in, checkout, contact), check the screenshot, not only the DOM: the form should close and a success state should replace it, telling the user what happens next (for example "open the email and click the link, then sign in") with a button to the next step. A success message shown under a form that is still on screen is a UI bug, even when the element has the hidden attribute or the success text exists. |
