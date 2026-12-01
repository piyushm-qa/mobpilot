import Link from "next/link";
import { Logo } from "@/components/icons";
import { cn } from "@/lib/utils";

/** The MobPilot wordmark, linking home. Styled with Tailwind utilities and the shared tokens. */
export function Brand({ className, gradientId = "mp-logo-brand" }: { className?: string; gradientId?: string }) {
  return (
    <Link
      href="/"
      className={cn(
        "inline-flex w-fit items-center gap-2.5 font-heading text-[19px] leading-none font-bold tracking-[-0.02em] text-ink no-underline",
        className
      )}
    >
      <Logo className="size-8 flex-none" gradientId={gradientId} />
      MobPilot
    </Link>
  );
}
