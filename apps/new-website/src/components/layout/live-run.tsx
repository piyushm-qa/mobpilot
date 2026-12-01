"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { BrandAndroid, BrandJira } from "@/components/icons";
import { cn } from "@/lib/utils";
import s from "./auth.module.css";

/**
 * The side panel's showcase: the real MobPilot window, a test run playing out, and the bug
 * screenshot it produces. Decorative (aria-hidden).
 *
 * - Server-rendered in its final state, which is also what people who prefer reduced motion see.
 * - With motion allowed, the tests queue, run and resolve one by one, and the failure marks the
 *   screenshot and files the bug.
 * - The loop pauses off screen and in background tabs, and never starts on phones, where the
 *   showcase is hidden.
 *
 * Ported from apps/website/assets/auth.js liveRun().
 */
type RowState = "queued" | "run" | "pass" | "fail";

const ROWS = [
  { code: "TC_CART_001", title: "Add item to cart", result: "pass" },
  { code: "TC_CART_003", title: "Empty cart message", result: "pass" },
  { code: "TC_CHK_001", title: "Coupon applies to total", result: "fail" },
  { code: "TC_CHK_002", title: "Pay with a saved card", result: "pass" },
] as const satisfies ReadonlyArray<{ code: string; title: string; result: "pass" | "fail" }>;

const LABEL: Record<RowState, string> = { queued: "Queued", run: "Running", pass: "Passed", fail: "Failed" };
const FINAL: RowState[] = ["pass", "pass", "fail", "run"];
const ROW_CLASS: Record<RowState, string> = { queued: s["is-queued"], run: s["is-run"], pass: s["is-pass"], fail: s["is-fail"] };

export function LiveRun() {
  const showcase = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [rows, setRows] = useState<RowState[]>(FINAL);
  const [justDone, setJustDone] = useState<number | null>(null);
  const [done, setDone] = useState(3);
  const [bugWaiting, setBugWaiting] = useState(false);
  const [markFound, setMarkFound] = useState(false);
  const [pingOn, setPingOn] = useState(false);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    const element = showcase.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (element.offsetParent === null) return; // hidden on phones: nothing to animate

    let timers: number[] = [];
    let visible = true;
    let looping = false;
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };
    const clearTimers = () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers = [];
    };
    const setRow = (index: number, state: RowState) => setRows((current) => current.map((value, i) => (i === index ? state : value)));

    const cycle = () => {
      clearTimers();
      if (!visible || document.hidden) {
        looping = false;
        return;
      }
      looping = true;
      setRows(ROWS.map(() => "queued"));
      setDone(0);
      setJustDone(null);
      setBugWaiting(true);
      setMarkFound(false);
      setPingOn(false);
      setScanning(false);
      let t = 700;
      ROWS.forEach((row, index) => {
        later(() => {
          setRow(index, "run");
          setScanning(true);
        }, t);
        t += 1150;
        later(() => {
          setRow(index, row.result);
          setJustDone(index);
          setDone(index + 1);
          if (row.result === "fail") {
            setPingOn(true);
            setMarkFound(true);
            later(() => setBugWaiting(false), 450);
          }
          if (index === ROWS.length - 1) setScanning(false);
        }, t);
        t += 280;
      });
      later(cycle, t + 3800);
    };

    const update = () => {
      const pause = !visible || document.hidden;
      setPaused(pause);
      if (pause) {
        clearTimers();
        looping = false;
      } else if (!looping) {
        cycle();
      }
    };

    setLive(true);
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        update();
      },
      { threshold: 0.15 }
    );
    observer.observe(element);
    document.addEventListener("visibilitychange", update);
    cycle();
    return () => {
      clearTimers();
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return (
    <div ref={showcase} className={cn(s.showcase, live && s["is-live"], paused && s["is-paused"])} aria-hidden="true" data-decorative="">
      {/* Decorative picture of the product (WCAG: incidental text in an image); hidden from assistive tech. */}
      <div className={s["app-window"]}>
        <div className={s["app-shot"]}>
          <Image src="/images/mobpilot-test-cases.webp" width={1280} height={800} alt="" sizes="(max-width: 900px) 100vw, 45vw" quality={75} />
          <span className={cn(s["shot-ping"], pingOn && s["is-on"])} />
        </div>
      </div>
      <div className={s["run-card"]}>
        <div className={s["run-head"]}>
          <div className={s["run-titles"]}>
            <span className={s["run-title"]}>Run #212 · Checkout</span>
            <span className={s["run-sub"]}>
              <BrandAndroid />
              Pixel 8 · Release 2.3
            </span>
          </div>
          <span className={s["run-count"]}>
            {done} of {ROWS.length} done
          </span>
        </div>
        <div className={s["run-progress"]}>
          <i style={{ width: `${(done / ROWS.length) * 100}%` }} />
        </div>
        <ul className={s["run-rows"]}>
          {ROWS.map((row, index) => (
            <li key={row.code} className={cn(ROW_CLASS[rows[index]], justDone === index && s["just-done"])}>
              <code>{row.code}</code>
              <span className={s.t}>{row.title}</span>
              <span className={s.s}>{LABEL[rows[index]]}</span>
            </li>
          ))}
        </ul>
        <div className={cn(s["run-bug"], bugWaiting && s["is-waiting"])}>
          <BrandJira />
          <span>
            <strong>BUG-014</strong> filed to Jira with screenshots and video
          </span>
        </div>
      </div>
      <div className={cn(s.evidence, scanning && s["is-scanning"])}>
        <div className={s["ev-screen"]}>
          <span className={s["ev-scan"]} />
          <i className={cn(s.ln, s.w80)} />
          <i className={cn(s.ln, s.w55)} />
          <div className={cn(s["ev-mark"], markFound && s["is-found"])}>
            <span className={s["ev-box"]}>
              <i className={cn(s.ln, s.w70)} />
              <i className={cn(s.ln, s.w45)} />
            </span>
            <b>1</b>
          </div>
          <i className={cn(s.ln, s.w65)} />
          <i className={cn(s.ln, s.w40)} />
          <span className={s["ev-btn"]} />
        </div>
      </div>
    </div>
  );
}
