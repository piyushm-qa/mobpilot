import { useState } from 'react';
import { Bot, Code2, Hand } from 'lucide-react';
import type { ActionEvent } from '@mobpilot/shared';
import { useLiveEvents } from '../../lib/live';
import { cx } from '../../lib/format';

interface Shown extends ActionEvent { key: number }
let seq = 0;

/**
 * Draws what the agent (or a script) just did on top of the mirror: a ripple
 * where it tapped, a trail for swipes, a box around the element and a label
 * like `Agent · Tap “Sign in”`. Coordinates are in source pixels of `size`.
 * `onAction` refreshes the picture at once, so the result of a tap shows while its ripple does.
 */
export function ActionOverlay({ kind, target, size, onAction }: { kind: 'device.action' | 'web.action'; target: string | null; size: { w: number; h: number } | null; onAction?: () => void }) {
  const [shown, setShown] = useState<Shown[]>([]);
  useLiveEvents((e) => {
    if (e.type !== kind || e.target !== target || e.source === 'user') return;
    const item = { ...e, key: ++seq };
    setShown((s) => [...s.slice(-3), item]);
    onAction?.();
    setTimeout(() => setShown((s) => s.filter((x) => x.key !== item.key)), 1500);
  });
  if (!size || !target) return null;
  const px = (v: number, of: number) => `${(v / of) * 100}%`;
  const last = shown.at(-1);
  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {shown.map((a) => (
        <div key={a.key}>
          {a.bounds && (
            <div className="action-flash absolute rounded-tag border-2 border-accent bg-accent/15 shadow-[0_0_0_3px_rgb(0_0_0/0.25)]"
              style={{ left: px(a.bounds.x, size.w), top: px(a.bounds.y, size.h), width: px(a.bounds.width, size.w), height: px(a.bounds.height, size.h) }} />
          )}
          {a.x !== undefined && a.y !== undefined && a.action !== 'swipe' && (
            <span className="tap-ripple absolute h-12 w-12 rounded-full border-[3px] border-white bg-accent/50 shadow-[0_0_12px_rgb(0_0_0/0.5)]"
              style={{ left: px(a.x, size.w), top: px(a.y, size.h) }} />
          )}
          {a.action === 'swipe' && a.x !== undefined && a.y !== undefined && a.to && (
            <svg className="action-flash absolute inset-0 h-full w-full" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none">
              <defs><marker id={`ah${a.key}`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="white" /></marker></defs>
              <line x1={a.x} y1={a.y} x2={a.to.x} y2={a.to.y} stroke="white" strokeOpacity="0.9" strokeWidth={Math.max(6, size.w / 90)} strokeLinecap="round" markerEnd={`url(#ah${a.key})`} />
            </svg>
          )}
        </div>
      ))}
      {last?.label && (
        <div key={last.key} className="action-flash absolute top-2 left-1/2 flex max-w-[90%] -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/10 bg-black/75 px-2.5 py-1 text-caption whitespace-nowrap text-white shadow-lg backdrop-blur">
          {last.source === 'agent' ? <Bot size={12} className="text-accent" /> : last.source === 'script' ? <Code2 size={12} /> : <Hand size={12} />}
          <span className={cx('font-medium', last.source === 'agent' && 'text-accent')}>{last.source === 'agent' ? 'Agent' : 'Script'}</span>
          <span className="truncate">{last.label}</span>
        </div>
      )}
    </div>
  );
}
