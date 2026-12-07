import { homeStepProgress } from "@t3tools/client-runtime/state/homeOnePage";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useGT } from "gt-react";

type StepProgress = NonNullable<ReturnType<typeof homeStepProgress>>;

/** One coloured segment per plan step: done green, current blue, pending grey; hover shows the name. */
export function HomeStepBar(props: { readonly progress: StepProgress }) {
  const gt = useGT();
  const { steps, current } = props.progress;
  const seen = new Map<string, number>();
  // Step names can repeat, so a key counts each name's occurrences.
  const keys = steps.map((step) => {
    const count = (seen.get(step.text) ?? 0) + 1;
    seen.set(step.text, count);
    return `${step.text}#${count}`;
  });
  return (
    <div role="list" aria-label={gt`Plan steps`} className="flex gap-1 ps-6">
      {steps.map((step, index) => {
        const state =
          step.status === "completed" ? "done" : index + 1 === current ? "now" : "pending";
        return (
          <Tooltip key={keys[index]}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  role="listitem"
                  data-step-state={state}
                  aria-label={gt`Step ${{ value: index + 1 }}: ${{ text: step.text }}`}
                  className="group/step flex h-4 min-w-0 flex-1 items-center outline-none"
                />
              }
            >
              <span
                className={cn(
                  "block h-1.5 w-full rounded-full transition-[filter] group-hover/step:brightness-125 group-focus-visible/step:ring-2 group-focus-visible/step:ring-inset group-focus-visible/step:ring-ring",
                  state === "done"
                    ? "bg-success"
                    : state === "now"
                      ? "bg-info-foreground"
                      : "bg-muted",
                )}
              />
            </TooltipTrigger>
            <TooltipPopup side="top">{`${index + 1}. ${step.text}`}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}
