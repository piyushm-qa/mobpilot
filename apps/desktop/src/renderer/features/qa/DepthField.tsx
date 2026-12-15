import { useId } from 'react';
import { TEST_DEPTHS, TEST_DEPTH_HINT, TEST_DEPTH_LABEL, type TestDepth } from '@mobpilot/shared';
import { cx } from '../../lib/format';

/** How many test cases the agent writes: the main flows, by risk (the usual choice), or everything. */
export function DepthField({ value, onChange, label = 'How many test cases', small, className }: {
  value: TestDepth; onChange: (d: TestDepth) => void; label?: string;
  /** The label in the size of a page instead of a dialog's fields. */
  small?: boolean;
  className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={className}>
      <legend className={cx('mb-1.5', small ? 'text-caption font-medium text-fg-2' : 'text-label font-semibold text-fg')}>{label}</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2">
        {TEST_DEPTHS.map((d) => (
          // relative: the sr-only radio is absolute; without a positioned card it sits against the page body, outside the
          // panel's scroll area, and focusing it on click scrolls the whole window.
          <label key={d} className={cx('relative cursor-pointer rounded-control border px-3 py-2 transition-colors has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-[var(--ring)]',
            value === d ? 'border-accent bg-accent-soft' : 'border-line bg-surface-1 hover:border-line-strong')}>
            <input type="radio" name={name} value={d} className="sr-only" checked={value === d} onChange={() => onChange(d)} />
            <span className="block text-label font-semibold">{TEST_DEPTH_LABEL[d]}</span>
            <span className="block text-caption text-fg-3">{TEST_DEPTH_HINT[d]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
