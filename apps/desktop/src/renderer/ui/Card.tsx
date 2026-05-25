import React from 'react';

export function Card({ title, children }: {
  title?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="rounded border border-slate-700 bg-slate-800 p-4">
      {title && (
        <h3 className="mb-3 text-sm font-semibold text-slate-300">{title}</h3>
      )}
      {children}
    </section>
  );
}
