import type { ScopedThreadRef } from "@t3tools/contracts";
import { CheckIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { HomeSnoozeMenu } from "./HomeSnoozeMenu";

/**
 * A card's Open / Settle / Snooze, always one group at the card's right, set apart from any
 * survey options. Under 640px of card width the group becomes one full-width row of equal
 * buttons below the text; the card is the `@container`.
 */
export function HomeCardActions(props: {
  /** `ask` has no Settle (a live question settles by being answered); `open` is Open only. */
  readonly variant: "settle" | "ask" | "open";
  readonly threadRef: ScopedThreadRef;
  readonly onOpen: () => void;
  readonly onSettle?: () => void;
}) {
  const separated = props.variant !== "open";
  return (
    <div
      data-home-actions
      className={cn(
        "ml-auto flex shrink-0 items-center gap-1",
        // Open-only sits inside a one-line row; the others wrap to their own full-width row.
        separated
          ? "border-l border-border/70 ps-2 @max-[40rem]:ml-0 @max-[40rem]:w-full @max-[40rem]:basis-full @max-[40rem]:border-l-0 @max-[40rem]:ps-0 @max-[40rem]:*:flex-1"
          : "@max-[40rem]:flex-col @max-[40rem]:items-stretch",
      )}
    >
      <Button size="xs" variant="ghost" onClick={props.onOpen}>
        Open
      </Button>
      {props.variant === "settle" ? (
        <Button size="xs" variant="ghost" onClick={props.onSettle}>
          <CheckIcon /> Settle
        </Button>
      ) : null}
      {props.variant === "open" ? null : <HomeSnoozeMenu threadRef={props.threadRef} />}
    </div>
  );
}
