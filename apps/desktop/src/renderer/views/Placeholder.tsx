export function Placeholder({ name }: { name: string }): JSX.Element {
  return (
    <div className="flex h-full items-center justify-center text-slate-400">
      <span className="text-lg">{name} — coming soon</span>
    </div>
  );
}
