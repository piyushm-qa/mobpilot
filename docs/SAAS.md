# MobPilot SaaS: plan, emails and landing page

This page collects everything discussed so far about turning MobPilot into a SaaS product: the plan agreed after the demo, the emails sent, the review notes on the drafts, and the landing page design work. Read it before working on any SaaS feature or on the public website.

Last updated: 27 Nov 2026

## Contents

1. [Summary](#1-summary)
2. [Timeline of the discussion](#2-timeline-of-the-discussion)
3. [The SaaS plan email (final, as sent)](#3-the-saas-plan-email-final-as-sent)
4. [How the email was drafted](#4-how-the-email-was-drafted)
5. [Points discussed but not in the final email](#5-points-discussed-but-not-in-the-final-email)
6. [Landing page](#6-landing-page)
7. [Open items](#7-open-items)
8. [Appendix: expansion plan email (18 Nov 2026)](#appendix-expansion-plan-email-18-nov-2026)

---

## 1. Summary

- **Decision (demo, 26 Nov 2026):** after the MobPilot demo, sir asked us to take MobPilot from a standalone desktop app to a commercial SaaS product that other companies subscribe to.
- **Model:**
  1. A company signs up on the website, creates its organization and starts a 14-day free trial.
  2. It invites its team and gives each person a role.
  3. Each member installs the desktop app and signs in.
  4. Testing still runs on their own connected phones and emulators.
  5. Data syncs to the cloud, and managers and clients use a web portal.
- **Components:** Public website, MobPilot Cloud, Desktop app, Web portal, AI gateway.
- **Roles:** Super Admin (our team), Organization Owner, Organization Admin, QA Lead, QA Tester, Viewer / Client.
- **Plans (draft):** Free Trial, Team, Business, Enterprise. Final prices come after the private beta.
- **Roadmap:** Phase 0 Foundation (in progress), then Cloud foundation, Sync and web portal, Launch readiness, Private beta and Public launch. The sent email has no durations.
- **AI:** move from each user's own Claude login to our AI gateway on a commercial Claude API account, with usage tracked per organization.
- **Landing page:** four versions were designed. **V2 (light) is the landing page.** It lives on this branch at [apps/website/index.html](../apps/website/index.html) and is live at https://mobpilot-website.vercel.app. Section 6 covers all versions, plus the product showcase page that was tried after them.

## 2. Timeline of the discussion

| Date | What happened |
|---|---|
| 18 Nov 2026 | Our CEO suggested expanding MobPilot with Regression, Load and Security testing. We wrote an expansion plan email, then added Real-World User Simulation and five more feature ideas (see the [appendix](#appendix-expansion-plan-email-18-nov-2026)). |
| 26 Nov 2026 (morning) | MobPilot demo to sir. Decision to move MobPilot to SaaS. First draft of the SaaS plan email and roadmap. |
| 26 Nov 2026 (midday) | A longer 15-section draft was reviewed. It was cut down, sections 8, 10, 12 and 13 were removed, and then all timelines were removed. |
| 26 Nov 2026 | The final email was sent (section 3). |
| 26 Nov 2026 (afternoon and evening) | Landing page designed in pen.dev and HTML: V1, then V2 (light), then V3 (dark). |
| 27 Nov 2026 | V4 (bug-hunt scroll animation, light) built. V2 chosen as the landing page for now. `SaaS` branch created. |

---

## 3. The SaaS plan email (final, as sent)

The text below is word for word what was sent. Only headings and bullets were added to make it readable here.

> Hello Sir,
>
> Thank you for your time today and for your feedback on the MobPilot demo.
>
> As discussed, the proposed next step is to transform MobPilot from a standalone desktop application into a commercial SaaS product that organizations can subscribe to and use for their QA operations.
>
> The objective is to establish MobPilot as an independent, scalable and commercially sustainable product. Below is the proposed product vision, business model, development scope and roadmap.

### 1. Business Objectives

- Establish MobPilot as an independent commercial SaaS product with recurring subscription revenue.
- Reduce manual testing efforts through AI-driven test planning, execution and bug reporting.
- Provide a centralized platform for QA teams, developers, managers and clients to collaborate on testing activities.
- Improve testing efficiency, requirement coverage and release quality.
- Target startups, mid-sized companies and enterprises.

### 2. Proposed SaaS Operating Model

- Organizations register through the MobPilot website and start a 14-day free trial.
- Organization admins invite team members and assign roles and project-level permissions.
- Team members install the MobPilot desktop application and securely sign in using their registered accounts.
- Testing continues to run on locally connected devices and emulators.
- Requirements, test cases, execution results, bugs, reports, screenshots and videos are synchronized with the cloud.
- Managers and clients can access project dashboards and reports through the web portal without requiring desktop installation.
- Organizations can manage their teams, subscriptions and AI usage through the web portal.

### 3. Proposed Product Architecture

- **Public Website:** Product features, subscription plans, demonstrations, documentation, registration and application downloads.
- **MobPilot Cloud:** Centralized account management, organizations, permissions, project data, subscriptions, storage and audit logs.
- **Desktop Application:** AI-powered testing agent, device and emulator management, test execution, bug reporting, evidence capture and offline testing capabilities where supported.
- **Web Portal:** Project dashboards, test cases, bug tracking, report management, client collaboration and organization settings.
- **AI Gateway:** Centralized AI provider integration, usage monitoring, cost management and subscription-based usage limits.

Test execution will remain on the customer's machine, while account management, collaboration, reporting and AI usage will be managed centrally through the cloud.

### 4. Minimum Viable Product (MVP) Scope

The proposed initial release will focus on the following capabilities:

- **Account Management:** Registration, email verification, password recovery and secure authentication across web and desktop applications.
- **Organization & Team Management:** Organization creation, team invitations, roles, permissions, project-level access and seat management.
- **Desktop Application Integration:** Cloud authentication, subscription validation, project synchronization and migration of existing local projects.
- **Cloud Synchronization:** Centralized management of requirements, test cases, scripts, execution history, bugs, reports and supporting evidence, including offline synchronization and conflict handling.
- **Web Portal:** Organization and project dashboards, test execution insights, bug tracking, PDF reports and secure client report sharing.
- **Subscription & Billing:** Free trial, monthly and annual subscription plans, payment integration, plan upgrades, downgrades and invoices.
- **AI Usage Management:** Organization-level usage tracking, subscription limits, additional usage packs and operational cost monitoring.
- **Super Admin Console:** Management of organizations, users, subscriptions, revenue, AI consumption, customer support and platform health.
- **Security & Data Management:** Organization-level data isolation, encryption, backups, audit logs, data export and deletion capabilities.

Existing MobPilot capabilities, including Jira and ClickUp integrations, will be retained as part of the SaaS transformation.

The final MVP scope will be refined based on technical and commercial feasibility.

### 5. Proposed User Roles

- **Super Admin:** Manages the entire MobPilot platform, organizations, subscriptions and customer support.
- **Organization Owner:** Has complete control over the organization, including subscription and billing management.
- **Organization Admin:** Manages team members, projects, roles and permissions.
- **QA Lead:** Manages test planning, test cases, execution activities, quality reporting and release approvals.
- **QA Tester:** Performs testing, manages test cases, reports bugs and generates reports.
- **Viewer / Client:** Accesses authorized project dashboards, testing progress and reports.

### 6. Proposed Subscription & Revenue Model

The following subscription structure is proposed as an initial commercial model:

- **Free Trial:** 14-day access with up to 3 users, 1 project and limited AI usage.
- **Team Plan:** Up to 10 users, 10 projects, standard AI usage and third-party integrations, including Jira and ClickUp.
- **Business Plan:** Up to 50 users, unlimited projects subject to fair usage, higher AI usage limits and priority support.
- **Enterprise Plan:** Customized user limits, AI usage, Single Sign-On (SSO), advanced audit reports and dedicated support.

Additional revenue opportunities may include:

- Additional AI usage packs.
- Additional user seats and storage.
- Premium technical support.
- Enterprise-specific customization.

The proposed subscription limits are indicative. Final pricing and plan benefits will be determined based on customer feedback, actual AI consumption, operational costs and market validation during the private beta.

### 7. Development Roadmap

**Phase 0 – Product Foundation (In Progress)**
- Stabilize existing MobPilot features.
- Complete database improvements.
- Improve AI-generated test cases, test execution reliability and reporting accuracy.
- Implement requirement traceability.
- Prepare the existing application for cloud integration.

**Phase 1 – Cloud Foundation & Organization Management**
- Establish the multi-tenant SaaS architecture.
- Implement centralized authentication and account management.
- Develop organization, team, role and permission management.
- Integrate secure cloud authentication with the desktop application.
- Ensure complete data isolation between organizations.

**Phase 2 – Cloud Synchronization & Web Portal**
- Implement project, test case, bug, report and evidence synchronization.
- Enable migration of existing local projects.
- Implement offline synchronization and conflict management.
- Develop organization and project dashboards.
- Enable secure reporting and client collaboration.

**Phase 3 – Commercial & Launch Readiness**
- Develop the public MobPilot website.
- Implement subscription management, billing and payment integration.
- Establish centralized AI integration and usage management.
- Develop the Super Admin console.
- Implement email notifications and desktop application auto-updates.
- Prepare privacy policies and terms of service, and conduct security assessments.

**Phase 4 – Private Beta & Product Validation**
- Introduce MobPilot to 3–5 selected organizations for real-world project testing.
- Collect customer feedback and identify usability improvements.
- Monitor AI consumption, operational costs and product performance.
- Resolve critical issues identified during beta testing.
- Validate and finalize the subscription and pricing model.

**Phase 5 – Public Launch**
- Enable public registration and commercial subscriptions.
- Initiate product marketing and customer acquisition activities.
- Establish customer onboarding and support processes.
- Monitor product adoption, customer satisfaction and business performance.

Each phase will be validated against defined functional, quality, security and business acceptance criteria before progressing to the next phase.

### 8. AI Integration & Cost Management Strategy

MobPilot currently uses each user's own Claude login. For the SaaS version, all AI requests will go through our AI gateway on a commercial Claude API account, so we can track usage and cost per organization and apply plan limits. Enterprise customers may be able to use their own AI account. The agent is currently built on Claude, so we will keep the option open to add other AI providers later.

### 9. Key Risks & Mitigation Strategies

- **High AI Operational Costs:** Implement subscription-based usage limits, consumption monitoring and additional AI usage packs to maintain operational cost efficiency.
- **Cross-Organization Data Exposure:** Implement strict data isolation, role-based access controls and comprehensive security testing.
- **Cloud Synchronization Failures:** Implement offline queues, automatic retries and conflict resolution mechanisms to prevent data loss and duplication.
- **AI-Generated Testing Inaccuracies:** Implement requirement traceability, test result validation and execution monitoring to improve testing reliability.
- **Impact on Existing Functionality:** Perform continuous regression and migration testing throughout the development phases.
- **Uncontrolled Development Scope:** Maintain a clearly defined MVP scope and follow a phase-wise implementation approach.
- **Commercial Sustainability:** Validate the subscription model through private beta testing, operational cost analysis and customer feedback.

---

## 4. How the email was drafted

### First draft (26 Nov, after the demo)

The first draft had 9 sections: the idea, customer journey, architecture, modules, roles, plans, roadmap with durations, important points and risks. Content that was in it but did not reach the final email is listed in [section 5](#5-points-discussed-but-not-in-the-final-email).

### Review of the 15-section draft

A longer draft with 15 sections was reviewed. The review found:

**Fixes needed**
1. Notes from the drafting tool were left at the top and bottom of the email.
2. Markdown symbols (`##`, `**`, tables) would break in Outlook or Gmail.
3. Jira and ClickUp were listed as "planned", but MobPilot already sends bugs to both ([packages/integrations](../packages/integrations/src/index.ts)).
4. "Provider-independent AI gateway supporting OpenAI and Gemini" was overstated. The agent runs on the Claude Code CLI with MCP tools and skills ([process.ts](../packages/ai-orchestrator/src/process.ts) starts `claude` directly), so adding another provider means rebuilding the agent layer. The wording was changed to "keep the option open to add other providers later".
5. Section 10 (provider-independent from the start) contradicted section 12 (multiple providers as a future item).

**Improvements suggested**
- It was too long (over 2,000 words) and several sections repeated each other.
- There was too much hedging ("subject to feasibility", "can be considered").
- Phase 0 had no end date or fixed list of items.
- The timeline should be tied to the team size.
- Some phrases were generic.

### Later changes

1. Rewritten as a shorter email with no Markdown tables, so it pastes cleanly into an email client.
2. Removed the sections on team required, security and hosting, success metrics and next steps.
3. Removed all timelines (phase durations, Phase 0 target date, "5–6 months").
4. The sent version (section 3) is the final wording, built on these drafts.

## 5. Points discussed but not in the final email

These came up in the drafts and are still useful for planning. None of them are decisions yet.

**Customer journey (first draft)**
1. Visit the website and see the features, pricing and demo videos.
2. Sign up with email or Google/Microsoft and verify the email.
3. Create the organization (name, logo, time zone). The 14-day trial starts.
4. Invite team members by email and give each a role.
5. Download and install the desktop app (Windows, macOS, Linux).
6. Sign in from the app. It opens the browser, the user signs in once, and the app is linked to their account.
7. See the organization's projects and start testing.
8. Results sync to the cloud and the whole team can see them.
9. Upgrade to a paid plan from the web portal when the trial ends.

**Extra modules mentioned**
- Two-factor login.
- "Sign out of all devices".
- Card and UPI payments with GST invoices.
- Emails for invites, welcome, trial ending, payments, run finished and new bug.
- Signed installers with auto-update.
- In-app guide, help center and support chat. The setup wizard is already built.

**Roadmap estimates (removed from the email)**

| Phase | Estimate |
|---|---|
| Phase 1 | about 6 weeks |
| Phase 2 | about 6–8 weeks |
| Phase 3 | about 5–6 weeks |
| Phase 4 | about 4–6 weeks |

Phases 1–4 take about 5–6 months after Phase 0. This assumes 3–4 developers and 1 QA engineer, and is to be confirmed after Phase 0.

**Gate for each phase**

| Phase | Done when |
|---|---|
| 1 | Automated tests prove no organization can see another's data. |
| 2 | Sync tests show no lost or duplicated results. |
| 3 | Payments, subscriptions and security are fully tested. |
| 4 | Pilot companies use it every week with no critical bugs open. |

**Team proposed**
- Backend developers: 1–2.
- Frontend developer: 1.
- Desktop app developer: 1.
- QA engineer: 1.
- UI/UX designer, DevOps engineer and product manager: shared with other work.

**Hosting and compliance**
- AWS Mumbai region first, to be confirmed after cost evaluation. An EU region later.
- Encryption in storage and in transit.
- Private storage for APKs, documents and evidence.
- Audit logs, backups and disaster recovery.
- Data retention, export and deletion policies.
- An external security assessment before public launch.
- India's DPDP Act and GDPR, with a privacy policy, terms of service and a data processing agreement.

**Payments**
- Razorpay for India and Stripe for international customers were suggested.

**Draft plan comparison (15-section draft)**

| | Free Trial | Team | Business | Enterprise |
|---|---|---|---|---|
| Duration | 14 days | Monthly/Yearly | Monthly/Yearly | Custom |
| Users | Up to 3 | Up to 10 | Up to 50 | Custom |
| Projects | 1 | Up to 10 | Unlimited (fair use) | Custom |
| AI usage | Limited | Standard | Advanced | Custom |
| Cloud storage | Limited | Standard | Extended | Custom |
| Support | Standard | Standard | Priority | Dedicated |

**Success metrics**
- Active organizations.
- Trial-to-paid conversion.
- Monthly recurring revenue.
- Retention.
- AI cost per organization.
- Testing hours saved.
- Test run reliability.
- Sync success rate.

**Future enhancements (after the SaaS platform is stable)**
- Regression, load and security testing modules.
- Real-world user simulation.
- Multi-device parallel testing.
- A cloud device farm.
- CI/CD integrations.
- QA analytics.
- A release readiness score.
- Enterprise SSO.
- Multi-region hosting.

---

## 6. Landing page

### Chosen version

**V2 (light) is the landing page.** It is the design in the V2 artifact (https://claude.ai/artifact/Pc7xinEe9hi7RBx6AMQ1Kj), plus the responsive fixes below. It is committed on the `SaaS` branch as [apps/website/index.html](../apps/website/index.html) and is live at https://mobpilot-website.vercel.app. It is a single HTML file. It loads only:
- Google Fonts;
- `lenis@1.1.13` (smooth scrolling) from jsDelivr;
- `matter-js@0.20.0` (physics animation) from jsDelivr;
- `assets/mp-loader.css`, the 3D loader shown as a preloader while the page loads (at least 0.8 s, at most 4 s; not shown with reduced motion or without JavaScript). The account pages use the same loader. It is generated by `scripts/brand-loader.mjs` together with the copies in the desktop app and the Next.js site.

**Responsive:** the page has a proper `<!doctype html>` and viewport meta tag and was checked at 320, 375, 768, 1024 and 1440px wide. At every width there is no sideways scrolling and no cut-off text. On tablets and phones the hero app mock drops its sidebar and renders narrower, so it stays readable instead of shrinking to about a quarter of its size.

To view it, open the file in a browser. Alternatively, run `python -m http.server` in `apps/website` and open `http://localhost:8000`.

**Sections in order**
1. **Hero:** "Every requirement tested, with proof attached".
2. **Before / after:** "QA lives all over the place" and "Now it all lives in one place".
3. **How it works:** "From a PRD to a signed-off release in four steps".
4. **Platform:** "Runs on your machine. Shared through the cloud." (Desktop app, Cloud, Web portal).
5. **Features:** "Everything a QA team needs from requirement to release".
6. **Integrations:** "Plugs into the tools your team already uses" (Jira, ClickUp and others).
7. **Roles:** "The right view for everyone on the project" (Owner, Admin, QA Lead, QA Tester, Viewer / Client).
8. **Security:** "Your test data stays yours".
9. **Pricing:** "Start free. Grow with your QA team." (Free trial, Team, Business, Enterprise, matching the email).
10. **FAQ:** "Before you ask". Only one answer is open at a time.
11. **Private beta:** "Test MobPilot on a real project with us".

**Sign-up email form:** it checks the address in the browser, then opens `signup.html?email=…` with the address filled in. The sign-up page sends the account to the Cloud API (`apps/new_api`).

### All versions

All versions are in the local `design/` folder, which is not committed.

| Version | File | Notes |
|---|---|---|
| V1 | `design/mobpilot-landing.html`, `design/mobpilot-landing.pen` | First pass, built in pen.dev from the SaaS email. Reference: savetoshelf.com. |
| **V2 (chosen)** | `design/mobpilot-landing-v2.html`, `design/mobpilot-landing-v2-responsive.html` | Light theme, micro animations, colorful tool chips, before/after, FAQ, private beta block. Preview: https://claude.ai/artifact/Pc7xinEe9hi7RBx6AMQ1Kj |
| V3 | `design/mobpilot-landing-v3.html` | Dark theme version of V2, with glassy cards and a different roles layout. Preview: https://claude.ai/artifact/RY9uQVt51fcdidVqS8WRen |
| V4 | `design/mobpilot-landing-v4.html` | New layouts in a light theme with parallax. A bug flies down the page as you scroll, stops at each section with a status ("Spotted", "Linked", "Filed to Jira", "Fixed") and is caught in a trap at the end. Preview (private): https://claude.ai/artifact/5xJ2VP3jvWesfr17u9FAj4 |
| Product showcase | `design/mobpilot-showcase/index.html` (with `landing.css`, `release-inspection.webp`, `pilot-brief.txt`) | Tried in place of V2, never deployed. Shows the desktop testing workflow, the proposed SaaS onboarding and client portal, and the four proposed subscriptions. Visitors can explore an illustrative report and download a pilot brief generated in the browser. Moved out of `apps/website` on 1 Dec 2026 when V2 was put back as the landing page. |

### Design rules agreed during the reviews

Keep to these when changing the page:

**Layout**
- Panels and cards run edge to edge with a small gutter (12px), including the hero.
- Spacing is 80px section padding on desktop and 56px on mobile, 12px between panels, and about 40px from a heading to its content. Avoid large empty areas; the page should feel finished, like a product site.
- When a form sits beside content (account pages, and future portal or admin forms), the content and details go on the left and the form on the right, because people read left to right. Swap the panels with CSS `order` and keep the form first in the HTML, so keyboard and screen-reader users still reach it first. On phones only the form shows.
- Account pages fit the browser window on laptop and desktop screens with no page scrollbar; spacing tightens on shorter windows.

**Look**
- Follow MobPilot's colours. Use references for ideas only and restyle them in our theme; never copy them.
- No eyebrow labels or pill badges above headings, and no coloured glow.
- The purple stepped columns stay behind the hero product mock.
- Tool chips use the real tool icons in colour.
- The form panel of the account pages is plain white with no waves (the product owner removed them on 4 Dec 2026). The waves on dark stay on the details panel only.

**Content and behaviour**
- Content must be true to the product and the SaaS email. No invented customers, numbers or claims.
- Only one FAQ answer is open at a time. There is no search box in the FAQ.
- Cropped or truncated text (like "Sel…") counts as a bug.
- Animations must respect "reduced motion" settings.

### Website pages: layout, content and SEO

The account pages (`apps/website`: sign-up, sign-in, forgot and reset password, verify email, terms, privacy) set the pattern for every website page built later. Build only from the MobPilot design system (`MobPilot-Design-System/`, tokens in `4-Tokens/mobpilot-tokens.css`). The tokens are copied into the `:root` block of `apps/website/assets/auth.css` under the same names.

**Layout**
- **Split pages** (a form beside content) use two panels edge to edge with a 12 px gutter.
  - **Left:** the details panel.
  - **Right:** the white form panel.
  - Above 900 px wide the panels are swapped visually with CSS `order`. The form stays first in the HTML.
  - The form panel is `clamp(520px, 42vw, 760px)` wide (about 600 px on a 1440 screen) and the details panel takes the rest, so the white panel has no empty band beside the form.
  - At 900 px and below only the form shows, with its own logo.
- **Details panel:** the Night gradient. The system keeps it for "heroes, covers", and its cover page is built the same way. Violet itself stays an accent, about 10% of a screen, so it is never a half-page background. The panel holds, in order:
  1. the white horizontal lockup (`2-Logo/SVG/mobpilot-logo-horizontal-white.svg`, at least 96 px wide), which is the page's only logo on desktop;
  2. a two-tone headline: line 1 white, line 2 violet-300;
  3. one lead line in the dark-theme text-2;
  4. the waves on dark, anchored to the bottom edge.
- **No cards, illustrations or product showcases in the details panel.** The product owner removed the demo test-case card on 4 Dec 2026. The logo, headline, lead and waves are enough.
- **Form panel:**
  - **Top bar:** a back button on the left. Sign-in, sign-up and verify email go back to the landing page; forgot and reset password go back to sign-in. On sign-in and sign-up the other account action ("New to MobPilot? Start a free trial", "Already have an account? Sign in") sits on the right. On phones the back button is an arrow beside the logo, and the account prompt stays under the form.
  - The form is centred between the bars, 480 px wide.
  - **Bottom bar:** copyright, terms of service and privacy policy.
  - Field sizes: 44 px fields with a visible 13 px label and a 16 px Lucide icon at the start (mail, lock, user; text starts 40 px in). Focus shows a 2 px violet stroke. Errors show a red stroke and a 12 px message with an alert icon.
  - The 48 px primary button is full width.
  - "Forgot your password?" is right-aligned under the password field.
  - Alerts above a form carry an icon for their tone.
- **Waves:** only on the details panel (waves on dark, 22% of the window, anchored to the bottom edge). Never more than three layers, always behind content.
- **Design source:** the pen.dev file with every account screen, its states, the components and hand-off notes was saved as `untitled.pen` at the repo root. Move it to `design/mobpilot-account.pen`.
- **No page scrollbar** on laptop and desktop windows (1024×690 and up). Spacing steps down at 820 px and 700 px tall.

**Type** (design system tokens only)

| Element | Token | Size |
|---|---|---|
| Details headline | h1 | 40/48, 800 |
| Details headline at 820 px tall or less, and from 901 to 1199 px wide | h2 | 32/40 |
| Details headline on large screens | display | 56/64 |
| Form heading | h2 | 32/40, 700. Mobile 30/38 |
| Lead | body | 16/24 |
| Links and foot notes | body-s | 14/20 |
| Labels | label | 13/16, 600 |
| Hints and errors | caption | 12/16 |

Spacing is on the 4 px scale only.

**Copy**
- Headlines are two short sentences in sentence case, under 10 words in all, like the design system's examples ("Test every device."). For example: "Test every requirement. / Ship with proof."
- Every claim is a fact from this document or the landing page, such as the 14-day free trial, your own phones, emulators and browsers, or bugs with screenshots and video. No invented numbers, customers or quotes.
- No hype words: seamless, smarter, supercharge, revolutionary, AI-powered on everything.
- Buttons start with a verb and say what happens: "Create account", "Send reset link". The page name appears once.
- Placeholders say what to type ("Enter your work email"), not an example value.
- Legal pages (`terms.html`, `privacy.html`) hold a full draft of the terms of service and privacy policy, based on how the product works (a 14-day trial then read-only, bcrypt passwords, the `mp_rt` cookie, AI through the AI gateway, DPDP and GDPR). Highlighted placeholders still need the company's legal name, registered address, contact emails, grievance officer and court city. Have them reviewed by a lawyer, then index the pages and update `termsVersion` in `apps/new_api/src/utils/authConfig.ts`.
- The download page (`download.html`, at `/download`) holds the install steps for the desktop app: the download for the visitor's computer, Windows and Linux steps, and what to do after installing. It is the website's copy of the office server's `/download` page (`apps/admin/src/public/Download.tsx`), and `assets/download.js` uses the same rules to work out the visitor's computer. It lists the published installers from `GET /api/app/downloads` only when the `mobpilot-api` meta tag is an https address. Asking a plain-http or local address from the public site would fail, and browsers would first ask every visitor for access to their local network. Until then, the page reads the site's own list, `assets/downloads.json` (the `mobpilot-downloads` meta tag), whose installers are in the Vercel Blob store `mobpilot` (linked to the `mobpilot-website` project) under `downloads/<version>/`. Each entry has `platform`, `arch`, `version`, `file_name`, `size_bytes`, `sha512` (lowercase hex), `published_at` and `download_path`; links from this list must be `https://<store>.public.blob.vercel-storage.com/downloads/...`. `"sign_in": false` marks installers older than 4.1, which have no sign-in and no in-app updates, so the page leaves those steps out. To publish a new version: upload with `vercel blob put <file> --access public --pathname downloads/<version>/<file>` (the token is the project's `BLOB_READ_WRITE_TOKEN`), update the list, and deploy. The Hobby plan allows 1 GB of storage and 10 GB of downloads a month (about 30 Windows installers), and Vercel blocks the store for 30 days when either is passed. Without either list, the page points to the download link in the invite email. The office server's own download page can read the same list (`DOWNLOAD_LIST_URL`, `docs/OFFICE_SERVER.md` §6), so one list feeds both pages. The office server's invite emails link to this page (`DOWNLOAD_URL`), so the Download button works away from the office.
- The download page's macOS waitlist: on a Mac the page says MobPilot for macOS is coming soon and takes an email address. `api/waitlist.js` (a Vercel Function, `POST /api/waitlist`) saves `{ email, platform, joined_at }` as one private file per address, named by a hash of it, in the private Blob store `mobpilot-waitlist`, linked to the project as `WAITLIST_STORE_ID` with Vercel's OIDC identity (no stored token). Nothing else about the visitor is kept. It accepts only this site's own pages (Origin), small JSON bodies and valid addresses; a hidden field catches simple bots. To read the list: in `apps/website`, `vercel env pull .env.local`, then `npm run waitlist > waitlist.csv`. To remove someone, delete their file in the store (Vercel dashboard → Storage → mobpilot-waitlist). Each sign-up is one Blob advanced operation; the Hobby plan has 2,000 a month across the account, and passing a limit blocks Blob, downloads included, for 30 days. If the form is ever flooded, add a Vercel Firewall rate limit on `/api/waitlist` or take the form down. Tests: `npm test` in `apps/website`. When the API is public: set the meta tag and the CSP `connect-src` to its https address, and add the website's address to the API's `ALLOWED_ORIGINS`. Download links must be the API's own release files (`/api/app/releases/<id>/file`), and API text is set only as text.

**SEO checklist** (every indexable page)
- **Title:** 60 characters or fewer, as "Page name · MobPilot".
- **Meta description:** 160 characters or fewer, specific, with the page's main fact.
- **Robots:** `robots` is `index, follow`. Account steps (forgot, reset, verify, account) and placeholder pages are `noindex`.
- **Canonical and Open Graph:** a canonical clean URL, plus Open Graph (`og:title`, `og:description`, `og:url`, `og:image` 1200×630 at `assets/og-mobpilot.png`) and `twitter:card` `summary_large_image`.
  - The domain is `https://mobpilot-website.vercel.app` until the production domain is set. Then change it in these tags, `robots.txt` and `sitemap.xml`.
- **Sitemap:** new indexable pages are added to `sitemap.xml`.
- **Page structure:** one visible h1 per page. Decorative graphics are `aria-hidden`.

## 7. Open items

- Sir's feedback on the SaaS plan email.
- Phase 0 end date (removed from the email, still needed internally).
- Final MVP scope, SaaS architecture and database design, infrastructure and AI cost estimates, effort estimates.
- Final prices for each plan (after the private beta).
- Legal review of the draft terms of service and privacy policy, and the company details for their placeholders.
- Production domain for the website (canonical, Open Graph, robots.txt and sitemap.xml use the Vercel address until then).
- Hosting region and payment gateways to be confirmed.

---

## Appendix: expansion plan email (18 Nov 2026)

This email was sent before the SaaS decision, after our CEO suggested adding Regression, Load and Security testing. The SaaS plan treats these modules as future work that starts once the SaaS platform is stable. Below is the final version as drafted. Placeholders like [CEO name] were filled in when it was sent.

> **Subject:** MobPilot: expansion plan and future features
>
> Hi [CEO name],
>
> Thank you for your suggestions on MobPilot. Below is our plan for adding Regression Testing, Load Testing and Security Testing as separate modules, along with the Real-World User Simulation idea you shared. After that are other features we plan to add, and some future ideas that could make MobPilot stand out.

**Where MobPilot is today**
- The AI agent tests Android apps and their web admin panels. It reads the SOW/PRD, writes test cases, runs them on a real device or emulator, and logs bugs with screenshots, videos and PDF reports.
- A build audit checks the APK for risky permissions, third-party SDKs and Google Play policy issues before testing starts.
- We are now finishing the foundation work: a proper database, reliable test results and requirement traceability. All new modules build on it.

**1. Regression Testing (separate module)**
- Save tested flows as reusable suites (Smoke, Regression, Full) and re-run them on every new build, with one click or automatically.
- Saved tests run as scripts without the AI, so they are fast, repeatable and cost almost nothing per run.
- A build-to-build comparison shows new failures, fixed bugs and bugs that are still open.
- Smart selection runs only the tests for the modules that changed.
- Self-healing: if a button or screen changes slightly, the agent suggests a script fix instead of failing the test.
- Screenshot comparison catches unexpected UI changes.
- Tests can run on a schedule (for example nightly) or start automatically when a new build is uploaded.

**2. Load and Performance Testing**
- *Backend load testing:* simulate many users (for example 100, 1,000 or 5,000 at once) on the APIs the app uses. We measure response time, error rate and the point where the system breaks.
- We reuse the flows MobPilot already records (login, listing, checkout and so on) as load scenarios, so nobody writes scripts from scratch.
- We use an industry-standard open-source engine (k6). Small tests run locally and large tests run on cloud machines.
- *App performance:* CPU, memory, battery, app start time and screen load time on the device, plus page load time on the web panel, each with pass/fail limits.
- Load tests run only on staging/UAT, with client approval.

**3. Security Testing (high-level baseline)**
- *Mobile app (based on the OWASP mobile standard):* unsafe data storage, passwords or keys hard-coded in the app, unencrypted traffic, exposed app components and weak SSL handling.
- *APIs (OWASP API Top 10):* login and session checks, whether one user can see another user's data, missing limits on login/OTP attempts, and sensitive data in responses.
- *Web admin panel:* security headers, cookie settings, a scan for common vulnerabilities, and checks that a normal user cannot open admin pages.
- *Third-party libraries* with known vulnerabilities.
- *Output:* a security section in the QA report with severity and fix guidance for each finding.

**4. Real-World User Simulation (new module)**

*The problem:* 10 people use an app like Blinkit at the same time from different places. One of them gets an error and the other nine don't. Normal testing misses this because a tester checks one account, on one device, in one location. The difference usually comes from something about that one user:
- **Location:** a different pincode or delivery area, a different nearby store with different stock or prices, or an area at the edge of the delivery zone.
- **Device:** an older Android version, a small screen or a low-memory phone.
- **Network:** slow 3G, switching between Wi-Fi and mobile data, or the signal dropping mid-order.
- **Account and data:** a new user versus an old one, a saved cart or address, a used coupon, a different payment method or language.
- **Timing:** two users buying the last item or booking the same slot at the same moment.
- **App version:** some users still on an older version, or seeing a different A/B test.

*What we will build in MobPilot:*
- **Virtual users with realistic profiles:** each virtual user has their own test account, GPS location and pincode, device model, Android version, network speed, language, cart, address and order history. All data is generated test data, never real customer data.
- **Location library:** ready-made sets of cities and pincodes (serviceable, non-serviceable and edge-of-zone), so a tester can pick "10 users across 5 cities" in one click.
- **Parallel runs:** the same flow (for example search, add to cart, checkout) runs at the same time on 5–10 emulators or devices, each with a different profile. We set location, network speed and device settings automatically.
- **Same-moment tests:** many users act at the same second (buy the last item, apply the same coupon, book the same slot) to catch stock, payment and double-booking bugs.
- **Difference Finder:** when 9 users pass and 1 fails, MobPilot shows the failing user's results next to the passing ones and highlights what is different (for example "only fails at pincode 400070 on Android 11 with a slow network"). The bug report includes the exact conditions, screenshots, video and API logs, so developers can reproduce it.
- **Recreate a customer's problem:** when a real customer reports an error, the tester enters that customer's conditions (city, device, Android version, network, account type) and MobPilot recreates the same situation to reproduce the bug.
- **Real users under peak traffic:** combined with load testing, thousands of virtual API users create background traffic while 10 real devices run the app. This shows what real customers experience during a sale or a peak hour.
- **Scale:** start with emulators on our own machines, then expand to a cloud device farm for 50–100 real devices.

**5. Other planned features**
- **CrossFlow:** test the mobile app and the admin panel together in one run (for example, the admin approves an order and the app must show "Approved").
- **API Testing module:** also the base for load and security testing.
- **iOS support.**
- **Accessibility (WCAG) checks**, which more and more US/EU clients require.
- **Device compatibility matrix:** run the same tests on several Android versions and screen sizes.
- **QA dashboard:** pass-rate trends, bugs by module and release readiness.
- **Integrations:** sync bugs with Jira/ClickUp, send Slack/email notifications and trigger tests from CI/CD.

**6. Future ideas**
- **Design vs build check:** compare the built app with the Figma designs and flag wrong colors, fonts, spacing or missing elements.
- **AI user personas:** the agent uses the app as different users (a first-time user, an elderly user, an impatient user, someone with low vision) and reports where each one gets stuck. The result is a UX score for every release.
- **Overnight autonomous exploration:** the agent explores the whole app by itself overnight, maps every screen and reports crashes and dead ends by the morning.
- **Crash-to-test:** connect to Firebase Crashlytics. MobPilot reproduces real user crashes on a device and turns each one into a regression test.
- **Release risk score:** based on code changes and bug history, MobPilot predicts which modules are most likely to break and gives a go/no-go score before each release.
- **Bug-to-code link:** for each bug, the agent points the developer to the likely cause in the code and suggests a fix.
- **AI localization check:** test the app in 10+ languages and catch missing translations, cut-off text and broken right-to-left (Arabic) layouts.
- **Testing AI features in client apps:** check chatbots and AI features for wrong answers, unsafe replies and prompt attacks.
- **Store-ready pack:** check Play Store/App Store policy compliance and automatically create store screenshots for every device size.
- **Client portal:** clients follow test progress live, see reports and approve releases online.
- **Test by voice or chat:** a QA engineer or client describes a test in plain words ("check that a user can't book a past date") and MobPilot runs it straight away.

**Proposed order**
- Phase 1 (in progress): foundation
- Phase 2: Regression Testing + API Testing
- Phase 3: Security baseline + app performance
- Phase 4: Load Testing + Real-World User Simulation + CrossFlow
- Phase 5: iOS, accessibility, device matrix, dashboard
- After that: the future ideas, starting with the ones that add the most value for clients

Regression comes first because it saves the team time straight away. API testing is the base for load testing, security testing and the user simulation module.

> I'm happy to walk you through any part of this in more detail.
>
> Best regards,
> [Your name]

### Five more feature ideas (discussed the same day)

- **Automatic OTP and email verification:** MobPilot reads OTPs and email links by itself (test inbox such as Mailpit or Mailosaur, fixed staging OTP, virtual number or a test SIM), so signup and login flows run fully automatically, including overnight.
- **Push notification and deep link testing:** checks that every notification and link opens the right screen when the app is open, in the background or closed, including the logged-out case.
- **App upgrade testing:** installs the current store version, creates user data, upgrades to the new build, and checks that users stay logged in and keep their data. It also produces a "What changed in this build" report from the build audit.
- **Payment flow testing:** uses gateway test modes (Razorpay, Stripe, PayU, Cashfree) to check success, failure, timeout, double payment and refund, and that the app and admin panel show the same payment status.
- **Record and convert:** a tester uses the app manually and MobPilot turns the session into a test case and an automated regression script.

### How Real-World User Simulation would work (technical notes)

- **Building blocks that already exist:**
  - Every device command takes a device ID ([device-engine.ts](../packages/core-engine/src/device-engine.ts)).
  - Emulators can be listed and started ([avd.ts](../packages/core-engine/src/avd.ts)).
  - CPU, memory and battery are sampled.
  - Permissions can be set.
  - Saved Appium scripts run without the AI.
- **What each difference uses:**
  - **Location:** the emulator's GPS (`adb emu geo fix <lon> <lat>`).
  - **Network:** `adb emu network speed/delay` and `svc data disable`.
  - **Device:** different AVDs (Android 10–15, screen sizes, RAM).
  - **Account and data:** seeded test accounts, using generated data only.
  - **Language and time zone:** set when the emulator starts.
  - **App version:** an older APK on some devices.
  - **Same moment:** a sync point that releases all devices within about 100 ms.
  - **API capture:** a proxy for each emulator.
- **Limits:**
  - About 5–6 emulators per 32 GB machine.
  - Some apps detect fake GPS on real phones.
  - The client's staging server needs realistic stores and delivery zones.
  - Android first.
