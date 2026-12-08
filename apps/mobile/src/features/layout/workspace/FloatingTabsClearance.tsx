import type { ReactNode } from "react";

export type FloatingTabsClearanceProps = {
  readonly children?: ReactNode;
  readonly paneWidth?: number;
  readonly disabled?: boolean;
  readonly reserveSafeAreaBottom?: boolean;
};

/** Only Android draws floating tabs over its pages. */
export function FloatingTabsClearance(props: FloatingTabsClearanceProps) {
  return <>{props.children}</>;
}
