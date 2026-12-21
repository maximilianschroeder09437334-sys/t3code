import { countOpenChecklistItems } from "@t3tools/client-runtime/state/checklist-view";
import { useRouter } from "@tanstack/react-router";
import { ChartNoAxesColumnIcon, HomeIcon, ListChecksIcon, SettingsIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { isElectron } from "../../env";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useChecklistSnapshots } from "../../state/checklist";
import {
  resolveClientStageBackdropVariant,
  SidebarStageBackdrop,
  useSidebarStageBackdropVariant,
} from "../SidebarStageBackdrop";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ComputeClaimIndicator } from "./ComputeClaimIndicator";
import { HomeChecklist } from "./HomeChecklist";
import { T, useGT } from "gt-react";

type HomeChecklistProps = Omit<ComponentProps<typeof HomeChecklist>, "embedded">;

function HeaderIconButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={props.label}
            onClick={props.onClick}
            // 40px tap target on phones, where the header is the only way to these pages.
            className="size-10 sm:size-7 [-webkit-app-region:no-drag]"
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{props.label}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * Home's top bar: the title (on the starry strip in the nightly stage), the Checklist pill with
 * its popover, and the Pull requests, Usage and Settings buttons in one row.
 */
export function HomeHeaderBar(props: { readonly checklist: HomeChecklistProps }) {
  const gt = useGT();
  const router = useRouter();
  const stageVariant = resolveClientStageBackdropVariant(
    useSidebarStageBackdropVariant(useEnvironmentIdentificationMode()),
    isElectron,
  );
  const snapshots = useChecklistSnapshots(props.checklist.environmentIds);
  const openCount = snapshots.reduce(
    (total, { snapshot }) =>
      snapshot?.state === "ok" ? total + countOpenChecklistItems(snapshot.items) : total,
    0,
  );
  // The strip is the nightly artwork, white on dark; other stages keep the plain header. The
  // header must not clip it: the backdrop's own mask fades it out below the bar, like the sidebar's,
  // into the page background instead of cutting off at the bar's edge.
  const onNight = stageVariant === "nightly";
  return (
    <WorkspacePageHeader
      electron={isElectron}
      className={cn("relative", onNight && "[--sidebar-stage-fade:var(--background)]")}
    >
      {onNight ? <SidebarStageBackdrop variant="nightly" /> : null}
      <span
        className={cn(
          "relative flex min-w-0 items-center gap-2 text-sm font-medium",
          onNight ? "text-white" : "text-foreground",
        )}
      >
        <HomeIcon
          className={cn("size-4 shrink-0", onNight ? "text-white/80" : "text-muted-foreground")}
          aria-hidden="true"
        />
        Home
      </span>
      <span className="ml-auto" />
      <div className="relative flex items-center gap-1 [-webkit-app-region:no-drag]">
        <ComputeClaimIndicator environmentIds={props.checklist.environmentIds} />
        <Popover>
          <PopoverTrigger
            render={
              <Button
                size="sm-pill"
                variant="secondary"
                className="h-10 sm:h-7"
                aria-label={gt`Checklist, ${{ openCount }} open`}
              />
            }
          >
            <ListChecksIcon className="size-3.5" aria-hidden="true" />
            {/* On a phone the word runs into the title; the icon and count stay. */}
            <span className="max-sm:sr-only">
              <T>Checklist</T>
            </span>
            <span className="text-muted-foreground tabular-nums">{openCount}</span>
          </PopoverTrigger>
          <PopoverPopup align="end" padding="none" className="w-[min(30rem,calc(100vw-2rem))]">
            <HomeChecklist {...props.checklist} embedded />
          </PopoverPopup>
        </Popover>
        <HeaderIconButton
          label={gt`Pull requests`}
          onClick={() =>
            void router.navigate({ to: "/pull-requests", search: readPullRequestListPreferences() })
          }
        >
          <PullRequestGlyph.pullRequest aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton label={gt`Usage`} onClick={() => void router.navigate({ to: "/usage" })}>
          <ChartNoAxesColumnIcon aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton
          label={gt`Settings`}
          onClick={() => void router.navigate({ to: "/settings" })}
        >
          <SettingsIcon aria-hidden="true" />
        </HeaderIconButton>
      </div>
    </WorkspacePageHeader>
  );
}
