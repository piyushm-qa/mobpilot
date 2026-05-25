import React from 'react';

export function Page({ title, actions, children }: {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
        <h2 className="text-xl font-semibold">{title}</h2>
        {actions}
      </header>
      <div className="flex-1 overflow-auto p-6">{children}</div>
    </div>
  );
}
