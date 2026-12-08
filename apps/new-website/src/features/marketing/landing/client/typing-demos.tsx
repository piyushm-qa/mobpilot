"use client";

import { useEffect } from "react";

const PROMPTS: [string, string][] = [
  ["Test the empty-cart flow on Pixel 8", "Run #212 finished: 41 passed, 3 failed, 2 blocked. Three new bugs filed with evidence."],
  ["Run the checkout regression on Chromium", "Run #213 finished: 28 passed, 1 failed. One new bug filed with a screen recording."],
  ["Check sign-up with a seven-digit OTP", "Run #214 finished: the OTP field accepted 7 digits. Bug filed against REQ-AUTH-02."],
];
const QUESTION = "Which checkout requirements failed on Android this week?";

/**
 * The two typing demos (the hero's app mock and the ask box), looping only while on screen and
 * stopping when the page unmounts. Off with reduced motion: the static text stays.
 */
export function TypingDemos() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let stopped = false;
    const observers: IntersectionObserver[] = [];
    const wait = (ms: number) => new Promise<void>((resolve, reject) => window.setTimeout(() => (stopped ? reject(new Error("stopped")) : resolve()), ms));
    const whileVisible = (el: Element) => {
      let visible = !("IntersectionObserver" in window);
      if (!visible) {
        const io = new IntersectionObserver((entries) => entries.forEach((e) => (visible = e.isIntersecting)), { threshold: 0.35 });
        io.observe(el);
        observers.push(io);
      }
      return async () => {
        while (!visible) await wait(400);
      };
    };
    const typeInto = async (node: Element, text: string) => {
      for (let i = 1; i <= text.length; i++) {
        node.textContent = text.slice(0, i);
        await wait(34 + Math.random() * 40);
      }
    };
    const show = (el: HTMLElement | null, on: boolean) => el && (el.style.opacity = on ? "1" : "0");

    const mock = document.querySelector("[data-mock-palette]");
    if (mock) {
      const typed = mock.querySelector("[data-typed]");
      const caret = mock.querySelector<HTMLElement>("[data-caret]");
      const status = mock.querySelector<HTMLElement>("[data-status]");
      const cards = [...mock.querySelectorAll(".bug")];
      const count = document.querySelector<HTMLElement>("[data-bugcount]");
      const ready = whileVisible(mock);
      let bugs = 14;
      void (async () => {
        await wait(1600);
        for (let k = 0; ; k = (k + 1) % PROMPTS.length) {
          await ready();
          show(status, false);
          cards.forEach((c) => c.classList.add("out"));
          await wait(450);
          if (typed) typed.textContent = "";
          show(caret, true);
          await wait(500);
          if (typed) await typeInto(typed, PROMPTS[k][0]);
          await wait(450);
          if (status) status.textContent = PROMPTS[k][1];
          show(status, true);
          bugs += 1;
          if (count) {
            count.textContent = String(bugs);
            count.classList.remove("bump");
            void count.offsetWidth;
            count.classList.add("bump");
          }
          for (const c of cards) {
            await wait(110);
            c.classList.remove("out");
          }
          await wait(6500);
        }
      })().catch(() => undefined);
    }

    const ask = document.querySelector("[data-ask]");
    if (ask) {
      const typed = ask.querySelector("[data-typed]");
      const caret = ask.querySelector<HTMLElement>("[data-caret]");
      const chips = ask.querySelector<HTMLElement>("[data-chips]");
      const rows = [...ask.querySelectorAll(".row")];
      const ready = whileVisible(ask);
      void (async () => {
        for (;;) {
          await ready();
          show(chips, false);
          rows.forEach((r) => r.classList.add("out"));
          await wait(400);
          if (typed) typed.textContent = "";
          show(caret, true);
          await wait(600);
          if (typed) await typeInto(typed, QUESTION);
          await wait(350);
          show(chips, true);
          await wait(300);
          for (const r of rows) {
            await wait(90);
            r.classList.remove("out");
          }
          await wait(6500);
          show(caret, false);
          await wait(900);
        }
      })().catch(() => undefined);
    }

    return () => {
      stopped = true;
      observers.forEach((io) => io.disconnect());
    };
  }, []);
  return null;
}
