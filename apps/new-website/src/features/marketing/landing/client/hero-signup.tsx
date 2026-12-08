"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The hero's email form checks the address, then opens /signup?email=…, which fills it in. The
 * "Book a demo" buttons scroll to that form, focus it and show their note under it.
 */
export function HeroSignup() {
  const router = useRouter();
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const forms = [...document.querySelectorAll<HTMLFormElement>("[data-signup]")];
    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const input = form.querySelector("input");
      const note = form.nextElementSibling;
      const email = input?.value.trim() ?? "";
      if (!EMAIL.test(email)) {
        if (note) note.textContent = "Enter a work email like name@company.com.";
        input?.focus();
        return;
      }
      if (note) note.textContent = "";
      router.push(`/signup?email=${encodeURIComponent(email)}`);
    };
    forms.forEach((form) => form.addEventListener("submit", onSubmit));

    const timers: number[] = [];
    const demoButtons = [...document.querySelectorAll<HTMLElement>("[data-focus-signup]")];
    const onDemo = (event: Event) => {
      const button = event.currentTarget as HTMLElement;
      const input = document.getElementById("email-hero") as HTMLInputElement | null;
      const note = input?.closest("form")?.nextElementSibling;
      timers.push(
        window.setTimeout(() => {
          input?.focus({ preventScroll: true });
          if (note && button.dataset.note) note.textContent = button.dataset.note;
        }, reduced ? 0 : 900)
      );
    };
    demoButtons.forEach((button) => button.addEventListener("click", onDemo));

    return () => {
      forms.forEach((form) => form.removeEventListener("submit", onSubmit));
      demoButtons.forEach((button) => button.removeEventListener("click", onDemo));
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [router]);
  return null;
}
