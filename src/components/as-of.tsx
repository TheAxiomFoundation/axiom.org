export function AsOf({ children }: { children: string | undefined }) {
  if (!children) return null;
  return <small data-as-of className="my-2 block break-words font-body text-sm leading-relaxed text-[var(--color-ink-secondary)]">{children}</small>;
}
