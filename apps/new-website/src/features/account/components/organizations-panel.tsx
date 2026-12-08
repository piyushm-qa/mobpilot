"use client";

import { Button, Input } from "antd";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { BrandLoader } from "@/components/ui/brand-loader";
import { FormField, fieldAria } from "@/components/ui/form-field";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { useActionForm } from "@/hooks/use-action-form";
import { useBrowserTimeZone } from "@/hooks/use-hydrated";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { cn } from "@/lib/utils";
import { ROLE_LABELS, organizationChip } from "../labels";
import { CreateOrganization, ORGANIZATION_NAME } from "../schemas";
import { createOrganizationAction, retryProvisioningAction } from "../server/actions";
import type { OrganizationSummary, ProvisioningStatus } from "../types";
import s from "./account.module.css";

/**
 * The organizations card's interactive part. The list comes from the server render. Each
 * organization still being set up gets a watcher that polls this site's
 * /api/organizations/:uuid until its workspace is ready, then refreshes the page's server data.
 */
export function OrganizationsPanel({
  organizations,
  canCreate,
  idempotencyKey,
}: {
  organizations: OrganizationSummary[];
  canCreate: boolean;
  idempotencyKey: string;
}) {
  const [readyNotice, setReadyNotice] = useState<string | null>(null);
  const settingUp = organizations.filter((org) => org.provisioningStatus !== "ready");

  return (
    <>
      {organizations.length === 0 ? (
        <p className={s.lead}>You&apos;re not in an organization yet. Create one to start your 14-day trial, or ask your admin for an invitation.</p>
      ) : (
        <ul className={s.orgs}>
          {organizations.map((org) => {
            const chip = organizationChip(org);
            return (
              <li key={org.uuid}>
                <div className="min-w-0">
                  <div className={s["org-name"]}>{org.name}</div>
                  <div className={s["org-meta"]}>
                    {ROLE_LABELS[org.role]} · {org.slug}
                  </div>
                </div>
                <span className={cn(s.chip, s[chip.tone])}>{chip.label}</span>
              </li>
            );
          })}
        </ul>
      )}
      {settingUp.map((org) => (
        <SetupWatcher
          key={org.uuid}
          organization={org}
          onReady={(ready) => setReadyNotice(ready.status === "trial" ? `${ready.name} is ready. Your 14-day trial has started.` : `${ready.name} is ready.`)}
        />
      ))}
      <FormMessage tone="success">{readyNotice}</FormMessage>
      {canCreate && <CreateOrganizationForm key={idempotencyKey} idempotencyKey={idempotencyKey} />}
    </>
  );
}

type PolledOrganization = Pick<OrganizationSummary, "uuid" | "name" | "status" | "trialDaysLeft" | "provisioningStatus">;

const FAST_POLL_MS = 1500;
const SLOW_POLL_MS = 5000;
const SLOW_AFTER_MS = 120_000;
const CAN_RETRY = new Set(["owner", "admin"]);

function SetupWatcher({ organization, onReady }: { organization: OrganizationSummary; onReady: (org: PolledOrganization) => void }) {
  const router = useRouter();
  const [status, setStatus] = useState<ProvisioningStatus>(organization.provisioningStatus);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [retrying, startRetry] = useTransition();
  const watching = status === "pending" || status === "running";

  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    let timer = 0;
    let failures = 0;
    const startedAt = Date.now();

    const poll = async () => {
      try {
        const response = await fetch(`/api/organizations/${encodeURIComponent(organization.uuid)}`, {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (stopped) return;
        if (response.status === 401) {
          // A Route Handler, not a page: it needs a full navigation, which the router does not do.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(`/api/session/end?next=${encodeURIComponent("/account")}`);
          return;
        }
        if (response.status === 404) {
          router.refresh();
          return;
        }
        if (!response.ok) throw new Error(`status ${response.status}`);
        const { organization: current } = (await response.json()) as { organization: PolledOrganization };
        failures = 0;
        setProblem(null);
        if (current.provisioningStatus === "ready") {
          setStatus("ready");
          onReady(current);
          router.refresh();
          return;
        }
        if (current.provisioningStatus === "failed") {
          setStatus("failed");
          router.refresh();
          return;
        }
        setStatus(current.provisioningStatus);
      } catch {
        if (stopped) return;
        failures += 1;
        // A network blip is not a failure of the setup: keep checking, and say so after a few misses.
        if (failures >= 3) setProblem("We can't check on the setup right now. We'll keep trying.");
      }
      timer = window.setTimeout(poll, Date.now() - startedAt > SLOW_AFTER_MS ? SLOW_POLL_MS : FAST_POLL_MS);
    };

    timer = window.setTimeout(poll, FAST_POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // Restart only when watching starts again (a retry), not on every status change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization.uuid, watching, round]);

  const retry = () =>
    startRetry(async () => {
      const result = await retryProvisioningAction(organization.uuid);
      if (result.status === "success") {
        setProblem(null);
        setStatus("pending");
        setRound((value) => value + 1);
        router.refresh();
      } else {
        setProblem(result.message ?? "We couldn't start the setup again. Try again in a moment.");
      }
    });

  if (status === "ready") return null;

  if (status === "failed") {
    return (
      <div className={cn(s.setup, s["setup-failed"])} role="status" aria-live="polite">
        <span>Setting up {organization.name} did not finish.</span>
        {CAN_RETRY.has(organization.role) ? (
          <Button size="small" onClick={retry} loading={retrying}>
            {retrying ? "Starting again…" : "Try again"}
          </Button>
        ) : (
          <span>Ask the organization&apos;s owner to try again.</span>
        )}
        {problem && <span className="basis-full">{problem}</span>}
      </div>
    );
  }

  return (
    <div className={s.setup} role="status" aria-live="polite">
      <BrandLoader size={36} decorative />
      <span>Setting up {organization.name}… This usually takes a few seconds.</span>
      {problem && <span className="basis-full text-muted">{problem}</span>}
    </div>
  );
}

function CreateOrganizationForm({ idempotencyKey }: { idempotencyKey: string }) {
  const form = useActionForm(createOrganizationAction, {
    schema: CreateOrganization,
    prepare: (data) => ({
      name: data.get("name"),
      time_zone: data.get("time_zone") || undefined,
      idempotency_key: data.get("idempotency_key"),
    }),
  });
  const nameLimit = useLengthLimit(ORGANIZATION_NAME.max);
  // The browser's time zone, read after hydration so the server and client render the same markup.
  const timeZone = useBrowserTimeZone();

  const err = form.errorOf("name") ?? (nameLimit.overLimit ? nameLimit.message : undefined);
  const formError = form.state.status === "error" && !form.state.fieldErrors ? form.state.message : undefined;

  return (
    <form className={s["org-form"]} {...form.formProps}>
      <FormMessage tone="error">{formError}</FormMessage>
      <input type="hidden" name="idempotency_key" value={idempotencyKey} />
      <input type="hidden" name="time_zone" value={timeZone} />
      <FormField id={form.fieldId("org-name")} label="New organization name" required hint={`${ORGANIZATION_NAME.min} to ${ORGANIZATION_NAME.max} characters.`} error={err}>
        <Input
          name="name"
          autoComplete="organization"
          placeholder="Enter the organization's name"
          defaultValue={form.state.values?.name}
          onChange={() => form.clear("name")}
          {...nameLimit.inputProps}
          {...fieldAria(form.fieldId("org-name"), { error: err, hint: true, required: true })}
        />
      </FormField>
      <SubmitButton pendingLabel="Creating…" pending={form.pending}>
        Create organization
      </SubmitButton>
    </form>
  );
}
