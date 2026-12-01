import { IconArrow, IconBuilding, IconCloud, IconLayers, IconPeople, IconPhone, IconTimer, IconWeb } from "@/components/icons";
import { cn } from "@/lib/utils";
import s from "./landing.module.css";
import { PilotBriefForm } from "./pilot-brief-form";
import { WorkflowDemo } from "./workflow-demo";

/** Landing page sections, ported from apps/website/index.html. Server Components; copy unchanged. */

export function Hero() {
  return (
    <section className={s.hero} aria-labelledby="hero-heading">
      <div className={cn(s.shell, s["hero-inner"])}>
        <h1 id="hero-heading">
          AI testing with
          <br />
          <span>proof you can share.</span>
        </h1>
        <p className={s.intro}>
          Turn Android and web requirements into repeatable tests. Show your team what passed, what failed, and exactly what happened on screen.
        </p>
        <div className={s["hero-actions"]}>
          <a className={s.action} href="#sample">
            Explore a test run <IconArrow className={s.icon} />
          </a>
          <a className={cn(s.action, s.secondary)} href="#pilot">
            Plan a pilot
          </a>
        </div>
      </div>
    </section>
  );
}

export function WorkflowSection() {
  return (
    <section className={s.shell} id="workflow" aria-labelledby="workflow-heading">
      <WorkflowDemo />
      <div className={s.handoff}>
        <div>
          <h3>Keep the test code</h3>
          <p>Export editable Playwright scripts for web checks or Appium scripts for Android. Run a saved check again when a fix lands.</p>
        </div>
        <div>
          <h3>File a bug where work happens</h3>
          <p>Review the finding, then send it to Jira or ClickUp. Export a PDF when a client needs to see the issue outside your tracker.</p>
        </div>
      </div>
    </section>
  );
}

const FLOW = [
  { tone: "violet", Icon: IconPhone, title: "Desktop studio", note: "Run locally" },
  { tone: "green", Icon: IconCloud, title: "Project cloud", note: "Sync evidence" },
  { tone: "coral", Icon: IconWeb, title: "Client portal", note: "Review results" },
] as const;

export function WorkspaceSection() {
  return (
    <section className={s.workspace} id="workspace" aria-labelledby="workspace-heading">
      <div className={cn(s.shell, s["section-wrap"], s["workspace-wrap"])}>
        <div className={s["workspace-intro"]}>
          <div>
            <h2 id="workspace-heading">A shared view of each release</h2>
            <p className={s["section-lead"]}>
              Today, QA runs tests in the desktop studio. The planned SaaS workspace will bring those runs into a shared project, so clients can review
              the evidence from a browser.
            </p>
          </div>
          <figure className={s["workspace-map"]}>
            <figcaption>
              Planned workspace <span>Release review</span>
            </figcaption>
            <ol className={s.flow}>
              {FLOW.map(({ tone, Icon, title, note }) => (
                <li key={title}>
                  <i className={cn(s["flow-icon"], s[tone])} aria-hidden="true">
                    <Icon className={s.icon} />
                  </i>
                  <b>{title}</b>
                  <small>{note}</small>
                </li>
              ))}
            </ol>
          </figure>
        </div>
        <div className={s["team-roles"]}>
          <h3>Planned project roles</h3>
          <article>
            <h3>Owners &amp; admins</h3>
            <p>Create the organization, invite colleagues, and assign project access. Owners will manage the subscription and the team’s AI allowance.</p>
          </article>
          <article>
            <h3>QA leads &amp; testers</h3>
            <p>Leads will agree on coverage and review release readiness. Testers will sign in to the desktop app, connect a device, and run the checks.</p>
          </article>
          <article>
            <h3>Managers &amp; clients</h3>
            <p>Open a shared project in the planned web portal to see test progress, review bugs, and read the release report with viewer access.</p>
          </article>
        </div>
      </div>
    </section>
  );
}

const PLANS = [
  { Icon: IconTimer, name: "Free Trial", size: "14 days", text: "Evaluate one release with up to 3 people on a single project.", detail: "Limited AI usage" },
  { Icon: IconPeople, name: "Team", size: "10 users", text: "Coordinate testing across up to 10 projects with a shared QA team.", detail: "Standard AI usage · Jira & ClickUp" },
  { Icon: IconLayers, name: "Business", size: "50 users", text: "Manage several QA teams with unlimited projects under fair-use limits.", detail: "Higher AI limits · Priority support" },
  { Icon: IconBuilding, name: "Enterprise", size: "Custom", text: "Agree on seats and AI capacity around your organization’s requirements.", detail: "SSO · Advanced audit reports · Dedicated support" },
] as const;

export function PlansSection() {
  return (
    <section id="plans" aria-labelledby="plans-heading">
      <div className={cn(s.shell, s["section-wrap"])}>
        <div className={s["plans-intro"]}>
          <h2 id="plans-heading">Find your team’s fit</h2>
          <p className={s["section-lead"]}>
            These are the proposed subscriptions for the SaaS launch. Plan limits may change during private beta. Prices will follow beta feedback.
          </p>
        </div>
        <div className={s["plan-grid"]}>
          {PLANS.map(({ Icon, name, size, text, detail }) => (
            <article key={name}>
              <h3>
                <Icon className={s.icon} />
                {name}
              </h3>
              <p className={s["plan-size"]}>{size}</p>
              <p>{text}</p>
              <p className={s["plan-detail"]}>{detail}</p>
            </article>
          ))}
        </div>
        <a className={s["text-link"]} href="#pilot">
          Build a pilot brief <span aria-hidden="true">→</span>
        </a>
      </div>
    </section>
  );
}

const QUESTIONS = [
  {
    q: "Where do the tests run?",
    a: "MobPilot runs on your desktop. Connect an Android phone or emulator to test an app, or open a website in your local Chromium browser.",
  },
  {
    q: "Can I start with just a specification?",
    a: "Yes. MobPilot can draft test cases from a spec for your team to review. Connect the app or website when you’re ready to run them.",
  },
  {
    q: "What can I share with my team?",
    a: "Export test cases and runnable scripts, or share a bug report with reproduction steps and screenshots. You can also send reviewed bugs to a configured Jira or ClickUp project.",
  },
  {
    q: "How would our team get started with SaaS?",
    a: "At launch, an owner would register an organization and start the proposed trial. An admin would invite the team, testers would sign in on desktop, and viewers would receive access to selected projects in the portal.",
  },
  {
    q: "What stays on our machines?",
    a: "The desktop app runs tests against the devices and browsers you connect. Today, project records and evidence are saved locally. The SaaS design adds cloud sync for requirements, scripts, results, bugs, and evidence, with access managed by organization and project.",
  },
] as const;

export function QuestionsSection() {
  return (
    <section className={s.questions} id="questions" aria-labelledby="faq-title">
      <div className={cn(s.shell, s["section-wrap"], s["questions-wrap"])}>
        <h2 id="faq-title">Common questions</h2>
        <div>
          {QUESTIONS.map(({ q, a }) => (
            <details key={q} name="faq">
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function PilotSection() {
  return (
    <section className={s.pilot} id="pilot" aria-labelledby="pilot-heading">
      <div className={cn(s.shell, s["section-wrap"], s["pilot-inner"])}>
        <div>
          <h2 id="pilot-heading">Plan your first pilot</h2>
          <p className={s["section-lead"]}>
            Pick one journey your client cares about. Download a brief with the setup, the checks to run, and the evidence to review at the end.
          </p>
          <p className={s["pilot-note"]}>Use the brief with your QA lead while SaaS registration is in development.</p>
          <noscript>
            <p className={s["pilot-note"]}>
              <a className={s["text-link"]} href="/pilot-brief.txt" download>
                Download the pilot checklist
              </a>
            </p>
          </noscript>
        </div>
        <PilotBriefForm />
      </div>
    </section>
  );
}
