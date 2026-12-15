import { useCallback, useEffect, useRef, useState, type RefObject, type WheelEvent } from 'react';

/** Scrolling back down to within this many pixels of the bottom counts as returning to the latest. */
const NEAR_BOTTOM = 48;

/**
 * Keeps a chat-like scroll box on its newest content. Following stops only when the person scrolls up
 * (wheel, keys, scrollbar or touch) and starts again when they scroll back to the bottom or call `toLatest`.
 *
 * New rows, a tool card that grows, or the box getting shorter never stop it. The old check measured
 * the distance from the bottom on every scroll event. Rows that arrived between our jump and its
 * scroll event looked like the person scrolling up, so the panel stopped following while the agent worked.
 *
 * `mounted` is false while the box is not rendered yet (the session is still loading).
 */
export function useFollowBottom(box: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, mounted: boolean) {
  const following = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);

  const follow = useCallback((on: boolean) => { following.current = on; setAway(!on); }, []);

  const pin = useCallback(() => {
    const el = box.current;
    if (!el || !following.current) return;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }, [box]);

  const onScroll = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const top = el.scrollTop;
    const gap = el.scrollHeight - top - el.clientHeight;
    if (gap <= 1) follow(true); // at the bottom, also where shorter content leaves the box
    else if (top < lastTop.current - 1) follow(false); // the person scrolled up
    else if (gap <= NEAR_BOTTOM) follow(true); // and back down again
    lastTop.current = top;
  }, [box, follow]);

  // A wheel turn up stops following at once, so rows landing in the same frame don't pull the box back down.
  const onWheel = useCallback((e: WheelEvent) => {
    if (e.deltaY < 0 && (box.current?.scrollTop ?? 0) > 0) follow(false);
  }, [box, follow]);

  const toLatest = useCallback(() => { follow(true); pin(); }, [follow, pin]);
  /** Stops following, as scrolling up does: earlier rows are about to be shown. */
  const hold = useCallback(() => follow(false), [follow]);

  // Heights also change without a new row: a tool result, the plan strip or the message box growing.
  useEffect(() => {
    const el = box.current;
    const inner = content.current;
    if (!mounted || !el || !inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => pin());
    ro.observe(el);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [mounted, box, content, pin]);

  return { pin, onScroll, onWheel, toLatest, hold, away };
}
