import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BrandLoader } from "@/components/ui/brand-loader";
import { LandingPreloader } from "@/features/marketing/components/preloader";

describe("BrandLoader", () => {
  it("is a status that announces its label", () => {
    render(<BrandLoader label="Loading your account…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your account…");
  });

  it("announces 'Loading' when it has no label", () => {
    render(<BrandLoader />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("is hidden from assistive technology when decorative", () => {
    const { container } = render(<BrandLoader decorative />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("sizes itself from --mp-size", () => {
    const { container } = render(<BrandLoader size={40} />);
    expect((container.firstElementChild as HTMLElement).style.getPropertyValue("--mp-size")).toBe("40px");
  });
});

describe("LandingPreloader", () => {
  // A render in the browser is a client-side navigation: the page's inline script did not run
  // (React does not execute it), so the cover must lift at once, without a fade.
  it("lifts straight away when rendered on the client", () => {
    render(<LandingPreloader />);
    const cover = document.getElementById("mp-preloader")!;
    expect(cover.dataset.armed).toBeUndefined();
    expect(cover.dataset.lifted).toBe("1");
    expect(cover.dataset.instant).toBe("1");
  });
  // A full page load (the script arms and lifts the cover before React hydrates) is checked in a
  // browser: it needs the server-rendered HTML.
});
