import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import { cx } from './cx';

/*
 * Shared components, built to the MobPilot Design System v1.0 (boards 06 and 10). They take their
 * colours from the tokens in index.css, so they work in light and dark. Sizes, radii and type use
 * the design system scale: controls 32 / 40 / 48, fields 44, rounded-control (10), rounded-card (20).
 */

// ─── Button ─────────────────────────────────────────────────────────────────

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg';

// One primary action per view. Secondary supports it, outline is neutral, ghost is for toolbars,
// danger only destroys. Disabled controls turn grey instead of fading.
const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-surface-3 disabled:text-fg-disabled',
  secondary: 'bg-accent-soft text-accent-text hover:bg-accent-soft-hover disabled:bg-surface-3 disabled:text-fg-disabled',
  outline: 'border border-line-strong bg-surface-1 text-fg hover:bg-surface-2 disabled:border-line disabled:bg-surface-1 disabled:text-fg-disabled',
  ghost: 'text-fg-2 hover:bg-surface-3 hover:text-fg disabled:text-fg-disabled',
  danger: 'bg-danger-strong text-white hover:bg-danger-strong-hover disabled:bg-surface-3 disabled:text-fg-disabled',
};
const SIZE: Record<Size, string> = {
  sm: 'h-8 px-3 text-label gap-1.5',
  md: 'h-10 px-4 text-label gap-2',
  lg: 'h-12 px-5 text-body-s gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center rounded-control font-semibold whitespace-nowrap transition-colors disabled:pointer-events-none',
        VARIANT[variant], SIZE[size], className,
      )}
      {...rest}
    >
      {loading ? <Loader2 size={size === 'lg' ? 18 : 16} className="animate-spin" /> : icon}
      {children}
    </button>
  );
});

/** Icon-only button. The label is its accessible name and its tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: 'sm' | 'md'; variant?: 'ghost' | 'outline' }>(function IconButton(
  { label, className, active, size = 'md', variant = 'ghost', ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-control transition-colors disabled:pointer-events-none disabled:text-fg-disabled',
        size === 'sm' ? 'h-8 w-8' : 'h-10 w-10',
        variant === 'outline' && 'border border-line-strong bg-surface-1',
        active ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-surface-3 hover:text-fg',
        className,
      )}
      {...rest}
    />
  );
});

// ─── Form controls ──────────────────────────────────────────────────────────

// 44px fields with a visible stroke. Focus turns the stroke violet with the focus ring;
// errors (inside Field) turn it red. Disabled fields go grey.
const FIELD = 'rounded-control border border-line-strong bg-surface-1 px-3.5 text-body-s font-medium text-fg placeholder:font-medium placeholder:text-fg-3 transition-[border-color,box-shadow] hover:border-fg-3 focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-[var(--ring)] disabled:border-line disabled:bg-surface-2 disabled:text-fg-disabled';
/** Full width, unless the caller sets one (w-32, w-60…): both classes together would leave the field full width. */
const fieldWidth = (className?: string): string | undefined => (/(^|\s)!?w-/.test(className ?? '') ? undefined : 'w-full');

/** Set by Field: the ids of its label text and of its hint or error. */
const FieldContext = createContext<{ labelId: string; noteId?: string; invalid: boolean } | null>(null);

interface FieldAria { 'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string; 'aria-invalid'?: InputHTMLAttributes<HTMLInputElement>['aria-invalid'] }

/**
 * Inside a Field, the control is named by the label text alone and described by the hint or error.
 * Field is a <label>, so without this the hint, "(optional)" and any button inside it (Show
 * password) became part of the field's name. A name the caller gives wins.
 */
function useFieldAria(props: FieldAria): FieldAria {
  const field = useContext(FieldContext);
  if (!field) return {};
  return {
    'aria-labelledby': props['aria-label'] || props['aria-labelledby'] ? props['aria-labelledby'] : field.labelId,
    'aria-describedby': [props['aria-describedby'], field.noteId].filter(Boolean).join(' ') || undefined,
    'aria-invalid': props['aria-invalid'] ?? (field.invalid || undefined),
  };
}

/**
 * `compact` gives a 40px field for toolbars and filters, level with 40px buttons. `icon` shows a
 * 16px icon inside the field on the left (mail, lock), as on the website's sign-in.
 */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { compact?: boolean; icon?: ReactNode }>(function Input({ className, compact, icon, ...rest }, ref) {
  const aria = useFieldAria(rest);
  const input = <input ref={ref} className={cx(FIELD, fieldWidth(className), compact ? 'h-10' : 'h-11', icon ? 'pl-10' : undefined, className)} {...rest} {...aria} />;
  if (!icon) return input;
  return (
    <div className="relative">
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 flex -translate-y-1/2 text-fg-3 [&>svg]:size-4">{icon}</span>
      {input}
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  const aria = useFieldAria(rest);
  return <textarea ref={ref} className={cx(FIELD, fieldWidth(className), 'py-2.5 leading-relaxed', className)} {...rest} {...aria} />;
});

export function Select({ className, children, compact, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { compact?: boolean }) {
  const aria = useFieldAria(rest);
  return (
    <select className={cx(FIELD, fieldWidth(className), compact ? 'h-10' : 'h-11', 'appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-10', className)}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%237b7790' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
      {...rest}
      {...aria}
    >
      {children}
    </select>
  );
}

export function Field({ label, hint, error, required, children, className }: { label: string; hint?: ReactNode; error?: string; required?: boolean; children: ReactNode; className?: string }) {
  const labelId = useId();
  const noteId = useId();
  return (
    <FieldContext.Provider value={{ labelId, noteId: error || hint ? noteId : undefined, invalid: Boolean(error) }}>
      <label className={cx('block', error && 'mp-invalid', className)}>
        <span className="mb-1.5 flex items-center gap-0.5 text-label font-semibold text-fg">
          <span id={labelId}>{label}</span>{required && <span className="text-danger" aria-hidden="true">*</span>}
          {!required && <span className="ml-1 font-medium text-fg-3">(optional)</span>}
        </span>
        {children}
        {error ? <FieldError id={noteId}>{error}</FieldError>
          : hint ? <span id={noteId} className="mt-1.5 block text-caption text-fg-3">{hint}</span> : null}
      </label>
    </FieldContext.Provider>
  );
}

export function FieldError({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <span id={id} role="alert" className="mt-1.5 flex items-center gap-1 text-caption font-semibold text-danger animate-fade-in">
      <AlertTriangle size={13} className="shrink-0" />{children}
    </span>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={cx('relative h-[22px] w-10 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')}>
      {/* left-0: without it the knob starts where a button centres its content (mid-track) and, when on,
          lands outside the track, over the first letter of the label next to it. */}
      <span className={cx('absolute top-0.5 left-0 h-[18px] w-[18px] rounded-full bg-white shadow-card transition-transform', checked ? 'translate-x-5' : 'translate-x-0.5')} />
    </button>
  );
}

// ─── Status, tags and data display ──────────────────────────────────────────

/**
 * Status tones. running is violet, queued neutral, skipped outlined; accent is the same violet as
 * running (kept for older call sites).
 */
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'running' | 'queued' | 'skipped';
const SOFT: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-fg-2',
  queued: 'bg-neutral-soft text-fg-2',
  skipped: 'border border-line-strong bg-transparent text-fg-3',
  accent: 'bg-accent-soft text-accent-text',
  running: 'bg-accent-soft text-accent-text',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
};
const DOT: Record<Tone, string> = {
  neutral: 'bg-fg-3', queued: 'bg-fg-3', skipped: 'bg-fg-disabled', accent: 'bg-accent', running: 'bg-accent',
  success: 'bg-success-solid', warning: 'bg-warning-solid', danger: 'bg-danger-solid', info: 'bg-info-solid',
};

/**
 * With `dot`: a status badge (pill, coloured dot and a word), e.g. Passed, Failed, Running.
 * Without: a tag (square-ish chip) for counts and labels, e.g. "Dev", "12 cases".
 */
export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return dot ? (
    <span className={cx('inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-caption font-semibold whitespace-nowrap', SOFT[tone], className)}>
      <span aria-hidden="true" className={cx('h-1.5 w-1.5 shrink-0 rounded-full', DOT[tone])} />
      {children}
    </span>
  ) : (
    <span className={cx('inline-flex h-6 items-center gap-1 rounded-tag px-2 text-caption font-semibold whitespace-nowrap', tone === 'neutral' ? 'border border-line bg-surface-2 text-fg-2' : SOFT[tone], className)}>
      {children}
    </span>
  );
}

/** Neutral tag for devices, platforms and environments; optional leading icon. */
export function Tag({ icon, children, className }: { icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex h-6 items-center gap-1 rounded-tag border border-line bg-surface-2 px-2 text-caption font-semibold whitespace-nowrap text-fg-2', className)}>
      {icon}{children}
    </span>
  );
}

export function StatusDot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  const color = DOT[tone];
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      {pulse && <span className={cx('absolute inset-0 animate-ping rounded-full opacity-60', color)} />}
      <span className={cx('relative h-2 w-2 rounded-full', color)} />
    </span>
  );
}

/** Progress bar: violet signal gradient by default, green for health. */
export function ProgressBar({ value, tone = 'accent', label, className }: { value: number; tone?: 'accent' | 'success'; label?: string; className?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}
      className={cx('h-2 overflow-hidden rounded-full bg-neutral-soft', className)}>
      <div className={cx('h-full rounded-full transition-[width] duration-300', tone === 'success' ? 'bg-success-solid' : 'bg-[image:var(--mobp-gradient-signal)]')} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('rounded-card border border-line bg-surface-1', className)} {...rest}>{children}</div>;
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cx('animate-spin text-fg-3', className)} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-kbd border border-line bg-surface-2 px-1.5 font-mono text-[11px] font-semibold text-fg-3">{children}</kbd>;
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center justify-center px-6 py-14 text-center animate-fade-in', className)}>
      {icon && <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-tile bg-accent-soft text-accent-text">{icon}</div>}
      <div className="text-title font-bold">{title}</div>
      {body && <div className="mt-1.5 max-w-md text-body-s text-fg-2">{body}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton rounded-control', className)} />;
}

/** Inline alert. Soft fill, status icon, title in the status colour. */
export function Alert({ tone = 'info', title, children, onClose, className }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title: ReactNode; children?: ReactNode; onClose?: () => void; className?: string }) {
  const icon = { info: <Info size={18} />, success: <CheckCircle2 size={18} />, warning: <AlertTriangle size={18} />, danger: <XCircle size={18} /> }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('flex items-start gap-3 rounded-tile px-4 py-3', SOFT[tone], className)}>
      <span className="mt-px shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-label font-bold">{title}</div>
        {children && <div className="mt-0.5 text-body-s break-words text-fg-2">{children}</div>}
      </div>
      {onClose && <button type="button" aria-label="Dismiss" onClick={onClose} className="shrink-0 rounded-tag p-0.5 text-fg-3 hover:text-fg"><X size={16} /></button>}
    </div>
  );
}

export function ErrorNote({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  return (
    <div role="alert" className={cx('flex items-start gap-2.5 rounded-control bg-danger-soft px-3.5 py-2.5 text-body-s font-semibold text-danger', className)}>
      <XCircle size={16} className="mt-0.5 shrink-0" />
      <span className="break-words">{error instanceof Error ? error.message : String(error)}</span>
    </div>
  );
}

// ─── Tabs and segmented control ─────────────────────────────────────────────

/**
 * Tabs switch views of the same object (underline). `variant="segmented"` switches ranges or
 * modes (a grey track with a white thumb); `size="sm"` fits it in a row of small buttons.
 */
export function Tabs<T extends string>({ value, onChange, items, className, variant = 'underline', size = 'md' }: {
  value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number; icon?: ReactNode; title?: string }[]; className?: string; variant?: 'underline' | 'segmented';
  size?: 'md' | 'sm';
}) {
  if (variant === 'segmented') {
    return (
      <div role="tablist" className={cx('inline-flex items-center gap-0.5 rounded-control bg-surface-3', size === 'sm' ? 'p-0.5' : 'p-1', className)}>
        {items.map((it) => (
          <button key={it.value} role="tab" aria-selected={value === it.value} type="button" title={it.title} onClick={() => onChange(it.value)}
            className={cx('inline-flex items-center gap-1.5 rounded-[7px] text-label font-semibold transition-colors', size === 'sm' ? 'h-7 px-2.5' : 'h-8 px-3',
              value === it.value ? 'bg-surface-1 text-fg shadow-card' : 'text-fg-2 hover:text-fg')}>
            {it.icon}{it.label}
            {it.count !== undefined && it.count > 0 && <span className="text-caption text-fg-3">{it.count}</span>}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div role="tablist" className={cx('flex items-center gap-1', className)}>
      {items.map((it) => (
        <button key={it.value} role="tab" aria-selected={value === it.value} type="button" title={it.title} onClick={() => onChange(it.value)}
          className={cx('relative inline-flex h-10 items-center gap-1.5 px-3 text-body-s font-semibold transition-colors',
            value === it.value ? 'text-accent-text' : 'text-fg-3 hover:text-fg')}>
          {it.icon}{it.label}
          {it.count !== undefined && it.count > 0 && (
            <span className={cx('rounded-tag px-1.5 text-caption', value === it.value ? 'bg-accent-soft text-accent-text' : 'bg-neutral-soft text-fg-2')}>{it.count}</span>
          )}
          {value === it.value && <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />}
        </button>
      ))}
    </div>
  );
}

// ─── Dialog ─────────────────────────────────────────────────────────────────

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog. Named by its title (and described by its description) for screen readers. Focus
 * starts on the first field (or a button marked data-autofocus), Tab stays inside, Escape closes,
 * and focus goes back to what had it before.
 */
export function Dialog({ open, onClose, title, description, children, footer, width = 640, icon }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode; width?: number; icon?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // Callers often pass a new onClose on every render; the effect below must run only when the
  // dialog opens, or every keystroke in a field would move focus back to the first one.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeRef.current(); return; }
      const box = panel.current;
      if (e.key !== 'Tab' || !box) return;
      const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) { e.preventDefault(); box.focus(); return; }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !box.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !box.contains(active))) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    (panel.current?.querySelector<HTMLElement>('input,textarea,select,button[data-autofocus]') ?? panel.current)?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-6 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} tabIndex={-1}
        className="flex max-h-full w-full flex-col overflow-hidden rounded-modal border border-line bg-surface-1 shadow-modal outline-none animate-pop-in" style={{ maxWidth: width }}>
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <div className="min-w-0 flex-1">
            {icon && <div className="mb-4">{icon}</div>}
            <h2 id={titleId} className="text-h4 font-bold tracking-[-0.01em] break-words">{title}</h2>
            {description && <div id={descriptionId} className="mt-1 text-body-s text-fg-2">{description}</div>}
          </div>
          <IconButton label="Close" size="sm" onClick={onClose}><X size={18} /></IconButton>
        </div>
        {children && <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">{children}</div>}
        {footer && <div className="flex items-center justify-end gap-3 border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmState { open: boolean; title: string; body?: string; danger?: boolean; confirmLabel?: string; resolve?: (v: boolean) => void }
const useConfirmStore = create<ConfirmState>(() => ({ open: false, title: '' }));

/** Promise-based replacement for window.confirm(). */
export function confirmDialog(opts: { title: string; body?: string; danger?: boolean; confirmLabel?: string }): Promise<boolean> {
  // Every field is set: setState merges, so a red "Delete" confirm would otherwise leave the next
  // ordinary confirm red, with the last one's body and button label.
  return new Promise((resolve) => useConfirmStore.setState({ body: undefined, danger: false, confirmLabel: undefined, ...opts, open: true, resolve }));
}

export function ConfirmHost() {
  const s = useConfirmStore();
  const close = (v: boolean) => { s.resolve?.(v); useConfirmStore.setState({ open: false, resolve: undefined }); };
  return (
    <Dialog open={s.open} onClose={() => close(false)} title={s.title} width={520}
      icon={s.danger ? <span className="flex h-11 w-11 items-center justify-center rounded-tile bg-danger-soft text-danger"><AlertTriangle size={20} /></span> : undefined}
      footer={<>
        {/* A careless Enter must not delete or disable: a danger confirm starts on Cancel. */}
        <Button data-autofocus={s.danger || undefined} variant="outline" onClick={() => close(false)}>Cancel</Button>
        <Button data-autofocus={s.danger ? undefined : true} variant={s.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{s.confirmLabel ?? 'Confirm'}</Button>
      </>}>
      {s.body && <p className="text-body-s text-fg-2">{s.body}</p>}
    </Dialog>
  );
}

// ─── Toasts ─────────────────────────────────────────────────────────────────

interface Toast { id: number; tone: 'success' | 'error' | 'info' | 'warning'; title: string; body?: string }
const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));
let toastId = 0;

export function toast(tone: Toast['tone'], title: string, body?: string): void {
  const id = ++toastId;
  useToasts.setState((s) => ({ items: [...s.items.slice(-3), { id, tone, title, body }] }));
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), tone === 'error' ? 7000 : 5000);
}
toast.error = (err: unknown, title = 'Something went wrong') => toast('error', title, err instanceof Error ? err.message : String(err));

/** Toasts confirm background actions: Midnight Ink surface, status icon, then they go. */
export function ToastHost() {
  const items = useToasts((s) => s.items);
  const ICON = { success: <CheckCircle2 size={18} className="text-success-solid" />, error: <XCircle size={18} className="text-danger-solid" />, info: <Info size={18} className="text-info-solid" />, warning: <AlertTriangle size={18} className="text-warning-solid" /> };
  return createPortal(
    <div role="status" aria-live="polite" className="pointer-events-none fixed right-5 bottom-5 z-[60] flex w-[360px] flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto flex items-start gap-3 rounded-tile bg-surface-inverse px-4 py-3 text-fg-inverse shadow-pop animate-pop-in">
          <span className="mt-px shrink-0">{ICON[t.tone]}</span>
          <div className="min-w-0 flex-1">
            <div className="text-label font-bold">{t.title}</div>
            {/* The whole message, never clamped: a cut-off error is no help. Long ones scroll. */}
            {t.body && <div className="mt-0.5 max-h-40 overflow-y-auto text-caption break-words opacity-80">{t.body}</div>}
          </div>
          <button type="button" aria-label="Dismiss" className="shrink-0 rounded-tag p-0.5 opacity-70 hover:opacity-100" onClick={() => useToasts.setState((s) => ({ items: s.items.filter((x) => x.id !== t.id) }))}><X size={16} /></button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

// ─── Layout helpers ─────────────────────────────────────────────────────────

/**
 * Page title (h2) with its subtitle and the page's actions. The breadcrumb is in the top bar.
 * `icon` is accepted for older call sites but not drawn: page titles stand on their own.
 */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3 border-b border-line px-8 pt-6 pb-5">
      {/* 16rem before the actions wrap below: a flex-1 title gave way to them ("Bu…", a subtitle a word per line). */}
      <div className="min-w-0 grow basis-64">
        {/* Titles wrap instead of being cut off ("Bu…"). */}
        <h1 className="text-h2 font-bold tracking-[-0.02em] break-words">{title}</h1>
        {subtitle && <div className="mt-1 text-body-s text-fg-2">{subtitle}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h3 className="mp-overline">{children}</h3>
      {action}
    </div>
  );
}

// ─── Refresh ────────────────────────────────────────────────────────────────

/** Refresh control that visibly spins until the work (and a short minimum) finishes. */
export function RefreshButton({ onRefresh, label = 'Refresh', iconOnly, size = 'sm', className }: {
  onRefresh: () => Promise<unknown> | void; label?: string; iconOnly?: boolean; size?: Size; className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try { await Promise.all([onRefresh(), new Promise((r) => setTimeout(r, 600))]); }
    catch (e) { toast.error(e, 'Refresh failed'); }
    finally { setBusy(false); }
  };
  const icon = <RefreshCw size={size === 'sm' ? 15 : 16} className={cx(busy && 'animate-spin text-accent-text')} />;
  if (iconOnly) return <IconButton size={size === 'sm' ? 'sm' : 'md'} label={busy ? 'Refreshing…' : label} disabled={busy} onClick={() => void run()} className={className}>{icon}</IconButton>;
  return <Button size={size} variant="ghost" icon={icon} disabled={busy} onClick={() => void run()} className={className}>{busy ? 'Refreshing…' : label}</Button>;
}

/** "1,234 / 100,000" under a long text field; turns amber near the limit and red over it. */
export function CharCount({ value, max, soft }: { value: string; max: number; soft?: number }) {
  const n = value.length;
  if (n === 0 || n < (soft ?? max * 0.6)) return null;
  return (
    <span className={cx('mt-1 block text-right font-mono text-caption tabular-nums', n > max ? 'text-danger' : n > max * 0.9 ? 'text-warning' : 'text-fg-3')}>
      {n.toLocaleString()} / {max.toLocaleString()}
    </span>
  );
}
