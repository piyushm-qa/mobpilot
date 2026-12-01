"use client";

import { useState, type FormEvent } from "react";
import { IconDownload } from "@/components/icons";
import { useLengthLimit } from "@/hooks/use-length-limit";
import s from "./landing.module.css";

/**
 * Builds the pilot brief in the browser and downloads it as a text file. Nothing is sent anywhere.
 */
const PLATFORMS = {
  android: { label: "Android app", setup: "Connect an Android phone or start an emulator. Choose the app package and record the build under test." },
  web: { label: "Website", setup: "Open the target website in Chromium. Record the test URL and the release under test." },
  both: {
    label: "Android app and website",
    setup:
      "Connect an Android phone or emulator and set up the website in Chromium. Record the app build and the web release, then run the journey on each target.",
  },
} as const;
type Platform = keyof typeof PLATFORMS;
const PLANS = ["Free Trial", "Team", "Business", "Enterprise"] as const;
const JOURNEY_MAX = 120;

function buildBrief(journey: string, platform: Platform, plan: string): string {
  return [
    "MobPilot pilot brief",
    "",
    `User journey: ${journey}`,
    `Platform: ${PLATFORMS[platform].label}`,
    `Proposed SaaS plan to evaluate: ${plan}`,
    "",
    "Setup",
    PLATFORMS[platform].setup,
    "",
    "Acceptance criteria",
    "Agree with the client on the starting conditions and expected outcome for this journey. Attach the requirement to the project.",
    "",
    "Test run",
    "Review the proposed test cases in Studio. Run the journey and record what passed, failed, or still needs checking.",
    "",
    "Client handover",
    "Export the cases and a report with screenshots for each confirmed bug. Record who will fix it, then rerun the saved check on the next build.",
    "",
    "Pilot decision",
    "Can QA repeat the check? Can a developer reproduce the finding? Does the client have enough evidence to make a release decision?",
    "",
    "SaaS evaluation",
    "Confirm seats, project access, expected AI usage, and how viewers should receive reports. Cloud sync, the client portal, and subscriptions are planned.",
  ].join("\r\n");
}

export function PilotBriefForm() {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const limit = useLengthLimit(JOURNEY_MAX);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const journey = String(data.get("journey") ?? "").trim();
    if (!journey) {
      setError("Enter the user journey you want to test.");
      form.querySelector<HTMLInputElement>("#pilot-journey")?.focus();
      return;
    }
    const url = URL.createObjectURL(
      new Blob([buildBrief(journey, data.get("platform") as Platform, String(data.get("plan")))], { type: "text/plain;charset=utf-8" })
    );
    const download = document.createElement("a");
    download.href = url;
    download.download = "mobpilot-pilot-brief.txt";
    document.body.append(download);
    download.click();
    download.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Pilot brief prepared. Share the downloaded text file with your QA lead.");
  }

  const describedBy = ["pilot-journey-hint", error || limit.overLimit ? "pilot-journey-error" : null].filter(Boolean).join(" ");

  return (
    <form
      className={s["pilot-form"]}
      noValidate
      onSubmit={onSubmit}
      onInput={() => {
        setStatus("");
        setError("");
      }}
    >
      <div className={s["form-row"]}>
        <div>
          <label htmlFor="pilot-platform">Platform</label>
          <select name="platform" id="pilot-platform" defaultValue="android">
            {(Object.keys(PLATFORMS) as Platform[]).map((key) => (
              <option key={key} value={key}>
                {PLATFORMS[key].label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="pilot-plan">Plan to evaluate</label>
          <select name="plan" id="pilot-plan" defaultValue="Free Trial">
            {PLANS.map((plan) => (
              <option key={plan}>{plan}</option>
            ))}
          </select>
        </div>
      </div>
      <label htmlFor="pilot-journey">User journey</label>
      <input
        name="journey"
        id="pilot-journey"
        placeholder="Describe the user journey"
        required
        aria-required="true"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...limit.inputProps}
      />
      <p className={s["field-hint"]} id="pilot-journey-hint">
        For example: complete a first purchase.
      </p>
      {(error || limit.overLimit) && (
        <p className={s["field-error"]} id="pilot-journey-error">
          {error || limit.message}
        </p>
      )}
      <button className={s.action} type="submit">
        Download pilot brief <IconDownload className={s.icon} />
      </button>
      <p className={s["brief-status"]} role="status">
        {status}
      </p>
    </form>
  );
}
