import { useCallback, useRef } from 'react';

/**
 * Vertical drag handle for resizing a panel. Captures pointer events on the
 * document while dragging so the user can keep dragging past the handle.
 *
 * `direction`: "left" means dragging right makes the *left* panel bigger
 * (use this on the right edge of the left panel). "right" is the inverse —
 * use it on the left edge of the right panel so dragging left grows the right.
 */
export function ResizeHandle({
  width,
  onResize,
  min = 200,
  max = 800,
  direction = 'left',
}: {
  width: number;
  onResize: (next: number) => void;
  min?: number;
  max?: number;
  direction?: 'left' | 'right';
}): JSX.Element {
  const dragState = useRef<{ startX: number; startWidth: number } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragState.current = { startX: e.clientX, startWidth: width };
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const onMove = (ev: PointerEvent): void => {
      const s = dragState.current;
      if (!s) return;
      const delta = ev.clientX - s.startX;
      const signed = direction === 'left' ? delta : -delta;
      const next = Math.min(max, Math.max(min, s.startWidth + signed));
      onResize(next);
    };
    const onUp = (ev: PointerEvent): void => {
      dragState.current = null;
      try { target.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }, [width, onResize, min, max, direction]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onPointerDown={onPointerDown}
      className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center"
      title="Drag to resize"
    >
      {/* visible rail — appears on hover/drag, subtle otherwise */}
      <div className="h-full w-px bg-zinc-800 transition-colors group-hover:bg-emerald-500/40" />
      {/* grabber dot pattern in the middle */}
      <div className="pointer-events-none absolute flex flex-col gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        <span className="block h-0.5 w-0.5 rounded-full bg-emerald-400" />
        <span className="block h-0.5 w-0.5 rounded-full bg-emerald-400" />
        <span className="block h-0.5 w-0.5 rounded-full bg-emerald-400" />
      </div>
    </div>
  );
}
