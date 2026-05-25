import React from 'react';

type Variant = 'primary' | 'secondary' | 'danger';
type Size = 'sm' | 'md';

const VARIANT_CLS: Record<Variant, string> = {
  primary: 'bg-indigo-600 hover:bg-indigo-500 text-white',
  secondary: 'bg-slate-700 hover:bg-slate-600 text-slate-100',
  danger: 'bg-red-700 hover:bg-red-600 text-white',
};

const SIZE_CLS: Record<Size, string> = {
  sm: 'px-2 py-1 text-xs',
  md: 'px-3 py-1.5 text-sm',
};

export function Button({ variant = 'primary', size = 'md', disabled, onClick, children }: {
  variant?: Variant;
  size?: Size;
  disabled?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`rounded font-medium transition-colors disabled:opacity-40 ${VARIANT_CLS[variant]} ${SIZE_CLS[size]}`}
    >
      {children}
    </button>
  );
}
