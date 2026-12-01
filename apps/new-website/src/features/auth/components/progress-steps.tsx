import { IconCheck } from "@/components/icons";
import s from "@/components/layout/auth.module.css";
import { cn } from "@/lib/utils";

const STEPS = ["Create account", "Verify email", "Set up organization"] as const;

/** Sign-up progress: three bars with labels. `current` is 1 to 3. */
export function ProgressSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className={s["progress-steps"]} aria-label="Sign-up progress">
      {STEPS.map((label, index) => {
        const step = index + 1;
        return (
          <li key={label} className={cn(step < current && s.done)} aria-current={step === current ? "step" : undefined}>
            <span className={s["progress-bar"]} />
            <span className={s["progress-label"]}>
              <IconCheck />
              {label}
              {step < current && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
