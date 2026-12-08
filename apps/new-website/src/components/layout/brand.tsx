import Link from "next/link";
import { Logo, Wordmark } from "@/components/icons";
import { cn } from "@/lib/utils";

/** The MobPilot lockup (the designer's mark and wordmark), linking home. */
export function Brand({ className, gradientId = "mp-logo-brand" }: { className?: string; gradientId?: string }) {
  return (
    <Link
      href="/"
      aria-label="MobPilot"
      className={cn(
        "inline-flex w-fit items-center gap-[7px] text-ink no-underline",
        className
      )}
    >
      <Logo className="size-8 flex-none" gradientId={gradientId} />
      <Wordmark className="h-8 w-auto flex-none" />
    </Link>
  );
}
