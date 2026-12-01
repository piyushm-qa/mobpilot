"use client";

import { useEffect, useState } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import { IconBug, IconFile, IconImage, IconPhone, Logo } from "@/components/icons";
import { cn } from "@/lib/utils";
import s from "./landing.module.css";

/**
 * The example test session: choose a stage to see its record and the matching phone screen.
 * Client leaf for the stage switcher. Without JavaScript the bug report (the final stage) is shown
 * and the stage buttons stay hidden, as on the old page.
 */
type StageId = "brief" | "run" | "report";

const STAGES: Array<{ id: StageId; title: string; text: string; tone: string; Icon: typeof IconFile }> = [
  { id: "brief", title: "Requirement", text: "Attach the spec and agree on what a successful journey should look like.", tone: "violet", Icon: IconFile },
  { id: "run", title: "Test run", text: "Follow each tap or click on your device, emulator, or browser. Guide the agent as it works.", tone: "green", Icon: IconPhone },
  { id: "report", title: "Bug report", text: "Compare the expected and observed behavior. Share the screenshot and steps to reproduce.", tone: "coral", Icon: IconBug },
];

const CAPTIONS: Record<StageId, string> = {
  brief: "Canvas tote · 1 item",
  run: "Item removed",
  report: "Your bag is empty",
};

export function WorkflowDemo() {
  const ready = useHydrated();
  const [stage, setStage] = useState<StageId>("report");

  useEffect(() => {
    // "Explore a test run" in the hero jumps to #sample: show the finished bug report there.
    const onHash = () => {
      if (window.location.hash === "#sample") setStage("report");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className={s["demo-frame"]} id="sample" tabIndex={-1}>
      <div className={s.studio}>
        <header className={s["studio-bar"]}>
          <div className={s["studio-brand"]}>
            <Logo className={s.mark} gradientId="mp-logo-studio" />
            MobPilot Studio
          </div>
          <span className={s["studio-path"]}>Storefront / Cart</span>
          <span className={s["sample-label"]}>Example session</span>
        </header>
        <div className={s["studio-grid"]}>
          <div className={s["workflow-choices"]} role="group" aria-label="Explore the example session">
            <h2 className={s["rail-title"]} id="workflow-heading">
              Test workflow
            </h2>
            {STAGES.map(({ id, title, text, tone, Icon }) => (
              <div key={id} className={cn(s.stage, stage === id && s.selected)}>
                <span className={cn(s["stage-icon"], s[tone])}>
                  <Icon className={s.icon} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
                <button type="button" aria-label={title} aria-controls={id} aria-pressed={stage === id} hidden={!ready} onClick={() => setStage(id)} />
              </div>
            ))}
          </div>
          <figure className={s["device-stage"]} data-screen={stage} aria-label="Illustrative Android screen">
            <div className={s.device}>
              <div className={s["device-status"]} aria-hidden="true">
                <span>9:41</span>
                <i />
                <span>▰</span>
              </div>
              <div className={s["shop-name"]}>
                <span className={s["shop-mark"]} aria-hidden="true">
                  S
                </span>
                Storefront
              </div>
              <div className={s["cart-title"]}>Your bag</div>
              <div className={s["cart-art"]} aria-hidden="true">
                <svg viewBox="0 0 112 112">
                  <path d="m23 39 61-4 8 61-69 4z" fill="#714cff" />
                  <path d="m84 35 8 7 8 51-8 3z" fill="#4933b4" />
                  <path d="M39 44V31a15 15 0 0 1 30 0v11" fill="none" stroke="#252341" strokeWidth="5" strokeLinecap="round" />
                  <path d="m44 64 8 7 14-18" fill="none" stroke="#d3ff82" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <div className={s["cart-caption"]}>{CAPTIONS[stage]}</div>
              <div className={s["home-line"]} aria-hidden="true" />
            </div>
            <figcaption>
              <IconPhone className={s.icon} />
              Android emulator
            </figcaption>
          </figure>
          <div className={s.sheet} aria-live="polite">
            <article className={s.record} id="brief" hidden={stage !== "brief"}>
              <div className={s.facts}>REQ-CART-04</div>
              <h3>Give shoppers a way back</h3>
              <dl>
                <dt>When</dt>
                <dd>A shopper removes the last item from their cart.</dd>
                <dt>Then</dt>
                <dd>Show an empty cart and a “Continue shopping” button.</dd>
              </dl>
              <div className={s.attachment}>
                <IconFile className={s.icon} />
                Source · Cart requirements
              </div>
            </article>
            <article className={s.record} id="run" hidden={stage !== "run"}>
              <div className={s.facts}>
                TC-CART-01 <strong>Failed</strong>
              </div>
              <h3>Empty the shopping cart</h3>
              <dl>
                <dt>Setup</dt>
                <dd>Open a cart with one item.</dd>
                <dt>Action</dt>
                <dd>Remove the item.</dd>
                <dt>Check</dt>
                <dd>Look for the button that returns to the shop.</dd>
              </dl>
              <div className={s.attachment}>
                <IconPhone className={s.icon} />
                Android emulator · Cart screen
              </div>
            </article>
            <article className={s.record} id="report" hidden={stage !== "report"}>
              <div className={s.facts}>
                BUG-CART-01 <strong>Failed check</strong>
              </div>
              <h3>“Continue shopping” is missing</h3>
              <dl>
                <dt>Expected</dt>
                <dd>The empty cart offers a way back to the shop.</dd>
                <dt>Observed</dt>
                <dd>The cart is empty. The button is missing.</dd>
              </dl>
              <div className={s.attachment}>
                <IconImage className={s.icon} />
                empty-cart.png
              </div>
            </article>
          </div>
        </div>
      </div>
    </div>
  );
}
