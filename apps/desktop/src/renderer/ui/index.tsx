import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import { cx } from '../lib/format';

// ─── Button ─────────────────────────────────────────────────────────────────

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover shadow-[0_1px_0_rgb(255_255_255/0.15)_inset]',
  secondary: 'bg-surface-3 text-fg hover:bg-surface-4 border border-line',
  outline: 'border border-line-strong text-fg hover:bg-surface-3',
  ghost: 'text-fg-2 hover:text-fg hover:bg-surface-3',
  danger: 'bg-danger-soft text-danger hover:bg-danger hover:text-white',
};
const SIZE: Record<Size, string> = {
  sm: 'h-7 px-2.5 text-[12px] gap-1.5 rounded-md',
  md: 'h-8 px-3 text-[13px] gap-2 rounded-lg',
  lg: 'h-10 px-4 text-[14px] gap-2 rounded-lg',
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
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-45',
        VARIANT[variant], SIZE[size], className,
      )}
      {...rest}
    >
      {loading ? <Loader2 size={size === 'sm' ? 13 : 15} className="animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({ label, className, active, size = 'md', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: 'sm' | 'md' }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-40 disabled:pointer-events-none',
        size === 'sm' ? 'h-6 w-6' : 'h-8 w-8',
        active ? 'bg-accent-soft text-accent' : 'text-fg-2 hover:bg-surface-3 hover:text-fg',
        className,
      )}
      {...rest}
    />
  );
}

// ─── Form controls ──────────────────────────────────────────────────────────

const FIELD = 'w-full rounded-lg border border-line bg-surface-1 px-3 text-[13px] text-fg placeholder:text-fg-3 transition-colors hover:border-line-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cx(FIELD, 'h-8', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(FIELD, 'py-2 leading-relaxed', className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(FIELD, 'h-8 appearance-none bg-[length:14px] bg-[right_8px_center] bg-no-repeat pr-8', className)}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238891a3' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Field({ label, hint, error, required, children, className }: { label: string; hint?: ReactNode; error?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', error && 'mp-invalid', className)}>
      <span className="mb-1.5 flex items-center gap-0.5 text-[12px] font-medium text-fg-2">
        {label}{required && <span className="text-danger" aria-hidden="true">*</span>}
        {!required && <span className="ml-1 font-normal text-fg-3">(optional)</span>}
      </span>
      {children}
      {error ? <FieldError>{error}</FieldError>
        : hint ? <span className="mt-1 block text-[12px] text-fg-3">{hint}</span> : null}
    </label>
  );
}

export function FieldError({ children }: { children: ReactNode }) {
  return (
    <span role="alert" className="mt-1 flex items-center gap-1 text-[12px] text-danger animate-fade-in">
      <AlertTriangle size={12} className="shrink-0" />{children}
    </span>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-surface-4')}>
      <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  );
}

// ─── Display ────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
const TONE: Record<Tone, string> = {
  neutral: 'bg-surface-3 text-fg-2 border-line',
  accent: 'bg-accent-soft text-accent border-transparent',
  success: 'bg-success-soft text-success border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
  danger: 'bg-danger-soft text-danger border-transparent',
  info: 'bg-info-soft text-info border-transparent',
};

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cx('inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[11.5px] font-medium whitespace-nowrap', TONE[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function StatusDot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  const color = { neutral: 'bg-fg-3', accent: 'bg-accent', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', info: 'bg-info' }[tone];
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      {pulse && <span className={cx('absolute inset-0 animate-ping rounded-full opacity-60', color)} />}
      <span className={cx('relative h-2 w-2 rounded-full', color)} />
    </span>
  );
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('rounded-xl border border-line bg-surface-1', className)} {...rest}>{children}</div>;
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cx('animate-spin text-fg-3', className)} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line bg-surface-2 px-1 font-mono text-[11px] text-fg-3">{children}</kbd>;
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center justify-center px-6 py-14 text-center animate-fade-in', className)}>
      {icon && <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface-2 text-fg-2">{icon}</div>}
      <div className="text-[14px] font-semibold">{title}</div>
      {body && <div className="mt-1.5 max-w-sm text-[13px] text-fg-3">{body}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton rounded-md', className)} />;
}

export function ErrorNote({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  return (
    <div className={cx('flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[12.5px] text-danger', className)}>
      <XCircle size={15} className="mt-0.5 shrink-0" />
      <span className="break-words">{error instanceof Error ? error.message : String(error)}</span>
    </div>
  );
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

export function Tabs<T extends string>({ value, onChange, items, className }: {
  value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number; icon?: ReactNode }[]; className?: string;
}) {
  return (
    <div role="tablist" className={cx('flex items-center gap-0.5', className)}>
      {items.map((it) => (
        <button key={it.value} role="tab" aria-selected={value === it.value} type="button" onClick={() => onChange(it.value)}
          className={cx('inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium transition-colors',
            value === it.value ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
          {it.icon}{it.label}
          {it.count !== undefined && it.count > 0 && <span className="rounded bg-surface-4 px-1 text-[11px] text-fg-2">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ─── Dialog ─────────────────────────────────────────────────────────────────

export function Dialog({ open, onClose, title, description, children, footer, width = 520 }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode; width?: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    panel.current?.querySelector<HTMLElement>('input,textarea,select,button[data-autofocus]')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" className="flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface-1 shadow-pop animate-pop-in" style={{ maxWidth: width }}>
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold">{title}</div>
            {description && <div className="mt-0.5 text-[12.5px] text-fg-3">{description}</div>}
          </div>
          <IconButton label="Close" size="sm" onClick={onClose}><X size={15} /></IconButton>
        </div>
        {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>}
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-2/50 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmState { open: boolean; title: string; body?: string; danger?: boolean; confirmLabel?: string; resolve?: (v: boolean) => void }
const useConfirmStore = create<ConfirmState>(() => ({ open: false, title: '' }));

/** Promise-based replacement for window.confirm(). */
export function confirmDialog(opts: { title: string; body?: string; danger?: boolean; confirmLabel?: string }): Promise<boolean> {
  return new Promise((resolve) => useConfirmStore.setState({ ...opts, open: true, resolve }));
}

export function ConfirmHost() {
  const s = useConfirmStore();
  const close = (v: boolean) => { s.resolve?.(v); useConfirmStore.setState({ open: false, resolve: undefined }); };
  return (
    <Dialog open={s.open} onClose={() => close(false)} title={s.title} width={420}
      footer={<>
        <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
        <Button data-autofocus variant={s.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{s.confirmLabel ?? 'Confirm'}</Button>
      </>}>
      {s.body && <p className="text-[13px] text-fg-2">{s.body}</p>}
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
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), tone === 'error' ? 7000 : 3800);
}
toast.error = (err: unknown, title = 'Something went wrong') => toast('error', title, err instanceof Error ? err.message : String(err));

export function ToastHost() {
  const items = useToasts((s) => s.items);
  const ICON = { success: <CheckCircle2 size={16} className="text-success" />, error: <XCircle size={16} className="text-danger" />, info: <Info size={16} className="text-info" />, warning: <AlertTriangle size={16} className="text-warning" /> };
  return createPortal(
    <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[340px] flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-line-strong bg-surface-2 px-3.5 py-3 shadow-pop animate-pop-in">
          <span className="mt-0.5">{ICON[t.tone]}</span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">{t.title}</div>
            {t.body && <div className="mt-0.5 line-clamp-4 text-[12px] break-words text-fg-3">{t.body}</div>}
          </div>
          <button type="button" className="text-fg-3 hover:text-fg" onClick={() => useToasts.setState((s) => ({ items: s.items.filter((x) => x.id !== t.id) }))}><X size={14} /></button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

// ─── Layout helpers ─────────────────────────────────────────────────────────

export function PageHeader({ title, subtitle, actions, icon }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-6 py-4">
      {icon && <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface-2 text-fg-2">{icon}</div>}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[16px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <div className="truncate text-[12.5px] text-fg-3">{subtitle}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-[11.5px] font-semibold tracking-wider text-fg-3 uppercase">{children}</h3>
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
  const icon = <RefreshCw size={size === 'sm' ? 13 : 15} className={cx(busy && 'animate-spin text-accent')} />;
  if (iconOnly) return <IconButton size={size === 'sm' ? 'sm' : 'md'} label={busy ? 'Refreshing…' : label} disabled={busy} onClick={() => void run()} className={className}>{icon}</IconButton>;
  return <Button size={size} variant="ghost" icon={icon} disabled={busy} onClick={() => void run()} className={className}>{busy ? 'Refreshing…' : label}</Button>;
}

/** "1,234 / 100,000" under a long text field; turns amber near the limit and red over it. */
export function CharCount({ value, max, soft }: { value: string; max: number; soft?: number }) {
  const n = value.length;
  if (n === 0 || n < (soft ?? max * 0.6)) return null;
  return (
    <span className={cx('mt-1 block text-right font-mono text-[11px] tabular-nums', n > max ? 'text-danger' : n > max * 0.9 ? 'text-warning' : 'text-fg-3')}>
      {n.toLocaleString()} / {max.toLocaleString()}
    </span>
  );
}
