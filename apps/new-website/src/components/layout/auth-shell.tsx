import type { ReactNode } from "react";
import { BrandClickUp, BrandJira, IconCalendar, IconDevices } from "@/components/icons";
import { cn } from "@/lib/utils";
import s from "./auth.module.css";
import { Brand } from "./brand";
import { LiveRun } from "./live-run";
import { SideHeading } from "./side-heading";

/**
 * The sign-up / sign-in shell: the form panel (each page's content) and the "Why MobPilot" side
 * panel. A Server Component; the only client parts are the side heading and the showcase animation.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className={s.page}>
      <main className={s.shell}>
        <section className={cn(s.panel, s["form-panel"])}>
          <Brand gradientId="mp-logo-auth" />
          <div className={s["form-wrap"]}>{children}</div>
        </section>
        <aside className={cn(s.panel, s["side-panel"])} aria-label="Why MobPilot">
          <div className={s["cols-wrap"]} aria-hidden="true">
            <div className={s.cols}>
              {Array.from({ length: 15 }, (_, i) => (
                <i key={i} />
              ))}
            </div>
          </div>
          <div className={s["side-copy"]}>
            <SideHeading />
            <p className={s["side-lead"]}>
              MobPilot reads your requirements, tests your app on your own phones and browsers, and hands back every bug with screenshots and video.
            </p>
          </div>
          <LiveRun />
          <ul className={s.facts}>
            <li>
              <span className={s["fact-icon"]}>
                <IconCalendar />
              </span>
              <span>14-day free trial, no card needed</span>
            </li>
            <li>
              <span className={s["fact-icon"]}>
                <IconDevices />
              </span>
              <span>Runs on your own devices</span>
            </li>
            <li>
              <span className={cn(s["fact-icon"], s.brands)} aria-hidden="true">
                <BrandJira className={s.jira} />
                <BrandClickUp className={s.clickup} />
              </span>
              <span>Files bugs to Jira and ClickUp</span>
            </li>
          </ul>
        </aside>
      </main>
    </div>
  );
}
