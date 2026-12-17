import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Eye, EyeOff, FileUp, MoreHorizontal, X } from 'lucide-react';
import { cx } from './cx';
import { Button, IconButton, Input, Skeleton } from './components';

/*
 * Components the admin panel needs on top of the desktop kit: a data table with its pagination,
 * a row menu, a password field with show/hide and a file picker. Same tokens, so they work in
 * the desktop app too.
 */

// ─── Row menu ───────────────────────────────────────────────────────────────

export interface MenuItem {
  label: string;
  run: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}

/**
 * "More" menu for a row. `name` names the row for screen readers ("Asha Rao: more").
 * The list opens in a layer of its own, so a table's scroll box never clips it, and above the
 * button when there is no room below. Arrow keys move, Escape closes and returns focus.
 */
export function RowMenu({ name, items }: { name: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const height = items.length * 36 + 12;
    const up = r.bottom + height + 8 > window.innerHeight && r.top - height - 8 > 0;
    setPlace({ top: up ? r.top - 4 : r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), up });
  }, [open, items.length]);

  // The list is drawn once its place is known (the layout effect above), so focus waits for that:
  // focusing on `open` alone found no list on the first open and left keyboard users on the button.
  useEffect(() => {
    if (open && place) list.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const buttons = list.current ? Array.from(list.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])')) : [];
      if (!buttons.length) return;
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
      buttons[next]?.focus();
    };
    const close = (): void => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <>
      <IconButton ref={trigger} label={`${name}: more`} size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreHorizontal size={16} />
      </IconButton>
      {open && place && createPortal(
        <div ref={list} role="menu" aria-label={`${name}: actions`}
          className="fixed z-[55] min-w-52 rounded-tile border border-line bg-surface-1 p-1.5 shadow-pop animate-pop-in"
          style={{ right: place.right, ...(place.up ? { bottom: window.innerHeight - place.top } : { top: place.top }) }}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" disabled={it.disabled}
              onClick={() => { setOpen(false); trigger.current?.focus(); it.run(); }}
              className={cx('flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-body-s font-semibold whitespace-nowrap hover:bg-surface-3 focus:bg-surface-3 focus:outline-none disabled:text-fg-disabled disabled:hover:bg-transparent',
                it.danger ? 'text-danger' : 'text-fg')}>
              {it.icon}{it.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Data table ─────────────────────────────────────────────────────────────

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Classes for the header and cells of this column (width, alignment). */
  className?: string;
  align?: 'left' | 'right';
}

/**
 * A table of records: header in sentence case, quiet hairlines, and the row's own action at the
 * end. Wide tables scroll sideways inside their box; the page itself never does. While loading
 * it shows skeleton rows; with no rows it shows `empty`.
 */
export function DataTable<T>({ columns, rows, rowKey, loading, empty, caption, className }: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  empty?: ReactNode;
  caption?: string;
  className?: string;
}) {
  const align = (c: Column<T>) => (c.align === 'right' ? 'text-right' : 'text-left');
  return (
    // relative: the table's screen-reader-only labels are placed inside this scroll box; without it they
    // were placed against the page and made a phone-width page scroll sideways.
    <div className={cx('relative overflow-x-auto', className)}>
      <table className="w-full border-collapse text-body-s">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b border-line">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx('mp-overline h-10 px-4 font-bold whitespace-nowrap first:pl-6 last:pr-6', align(c), c.className)}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows?.length
            ? Array.from({ length: 5 }, (_, i) => (
              <tr key={`skeleton-${i}`} className="border-b border-line">
                {columns.map((c) => <td key={c.key} className="h-14 px-4 first:pl-6 last:pr-6"><Skeleton className="h-4 w-3/4" /></td>)}
              </tr>
            ))
            : rows?.map((row) => (
              <tr key={rowKey(row)} className="border-b border-line transition-colors hover:bg-surface-2">
                {columns.map((c) => (
                  <td key={c.key} className={cx('h-14 px-4 align-middle first:pl-6 last:pr-6', align(c), c.className)}>{c.cell(row)}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
      {!loading && rows && rows.length === 0 && empty}
    </div>
  );
}

/** "26–50 of 112" with previous and next. Hidden when everything fits on one page. */
export function Pagination({ page, pages, total, limit, onPage, noun = 'people' }: {
  page: number; pages: number; total: number; limit: number; onPage: (page: number) => void; noun?: string;
}) {
  if (total === 0) return null;
  const from = (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
      <span className="text-body-s text-fg-2 tabular-nums">{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()} {noun}</span>
      {pages > 1 && (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" icon={<ChevronLeft size={16} />} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
          <span className="text-label text-fg-3 tabular-nums">Page {page} of {pages}</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next<ChevronRight size={16} /></Button>
        </div>
      )}
    </nav>
  );
}

// ─── Password field ─────────────────────────────────────────────────────────

/** Password input with a show/hide button. The button never submits the form. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { icon?: ReactNode }>(function PasswordInput({ className, icon, ...rest }, ref) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input ref={ref} type={shown ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" icon={icon} className={cx('pr-11', className)} {...rest} />
      <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(!shown)}
        className="absolute top-1/2 right-1.5 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-control text-fg-3 hover:bg-surface-3 hover:text-fg">
        {shown ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
});

// ─── File picker ────────────────────────────────────────────────────────────

export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
};

/**
 * Choose one file by clicking or dropping it. Shows the chosen file's name and size, with a
 * button to clear it. `label` is the field's name for screen readers.
 */
export function FilePicker({ label, accept, file, onFile, hint, disabled, invalid }: {
  label: string; accept?: string; file: File | null; onFile: (file: File | null) => void; hint?: ReactNode; disabled?: boolean; invalid?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  if (file) {
    return (
      <div data-field className={cx('flex min-h-14 items-center gap-3 rounded-control border bg-surface-1 px-3.5 py-2.5', invalid ? 'border-danger' : 'border-line-strong')}>
        <FileUp size={18} className="shrink-0 text-fg-3" />
        <div className="min-w-0 flex-1">
          <div className="text-body-s font-semibold break-all">{file.name}</div>
          <div className="text-caption text-fg-3 tabular-nums">{formatBytes(file.size)}</div>
        </div>
        <IconButton label={`Remove ${file.name}`} size="sm" disabled={disabled} onClick={() => { onFile(null); if (input.current) input.current.value = ''; }}><X size={16} /></IconButton>
      </div>
    );
  }
  return (
    <div
      data-field
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !disabled) onFile(f); }}
      className={cx('flex min-h-14 flex-wrap items-center gap-3 rounded-control border border-dashed px-3.5 py-2.5 transition-colors',
        over ? 'border-accent bg-accent-soft' : invalid ? 'border-danger' : 'border-line-strong bg-surface-1')}>
      <Button size="sm" variant="outline" icon={<FileUp size={16} />} disabled={disabled} aria-label={`Choose file: ${label}`} onClick={() => input.current?.click()}>Choose file</Button>
      <span className="text-body-s text-fg-3">{hint ?? 'or drop it here'}</span>
      {/* Opened by the button above; hidden from screen readers so the field isn't announced twice. */}
      <input ref={input} type="file" aria-hidden="true" accept={accept} className="sr-only" tabIndex={-1} disabled={disabled}
        onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </div>
  );
}
