import type { ReactNode } from "react";

export function UsageMeter({
  value,
  track = "bg-muted",
  fill = "bg-foreground",
  children,
}: {
  readonly value: number;
  readonly track?: string;
  readonly fill?: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className={`relative h-1.5 overflow-hidden rounded-full ${track}`}>
      <div className={`h-full rounded-full ${fill}`} style={{ width: `${value}%` }} />
      {children}
    </div>
  );
}
