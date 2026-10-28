import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cx } from '../lib/format';

/** GitHub-flavoured markdown; links open in the system browser. */
export const Markdown = memo(function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cx('prose-mp', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children: c }) => (
            <a href={href} onClick={(e) => { e.preventDefault(); if (href) void window.mobpilot?.openExternal(href); }}>{c}</a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
});
