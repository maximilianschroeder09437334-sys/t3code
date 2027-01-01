import { T, Var, useGT } from "gt-react";
import {
  claimJobKey,
  claimOverdueBy,
  claimsForThread,
  type DisplayClaim,
  formatClaimResources,
  formatClaimElapsed,
  formatClaimClock,
} from "@t3tools/client-runtime/state/compute-claim-view";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect } from "react";
import { UsageMeter } from "../ui/UsageMeter";
import { ArrowRightIcon, CpuIcon } from "lucide-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentConnection } from "../../state/presentation";
import { useComputeClaimRows, useComputeClaimSnapshots } from "../../state/computeClaim";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export function ClaimSummary({ job }: { job: DisplayClaim }) {
  const gt = useGT();
  const now = Date.parse(useNowMinute() + ":00Z");
  const overdue = claimOverdueBy(job.etaAt, now);
  if (job.unconfirmed) {
    return (
      <div className="text-xs text-muted-foreground wrap-anywhere">
        <div>{job.what || job.owner}</div>
        <T>Past its planned end, may be done</T>
        {overdue && (
          <>
            {" · "}
            <span className="whitespace-nowrap">{overdue}</span>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 text-xs tabular-nums">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 font-medium wrap-anywhere">{job.what || job.owner}</span>
          {job.progress !== undefined && (
            <span className="shrink-0 font-medium">{job.progress}%</span>
          )}
        </div>
        {job.progress !== undefined ? (
          <div role="progressbar" aria-label={gt`Job progress`} aria-valuenow={job.progress}>
            <UsageMeter value={job.progress} />
          </div>
        ) : (
          <span className="sr-only">
            <T>Progress not reported</T>
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1 text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <CpuIcon className="size-3.5 shrink-0" aria-hidden />
          {formatClaimResources(job)}
        </div>
        <div className="flex flex-wrap items-center gap-x-0.5 gap-y-1 text-2xs">
          <span>
            <span className="sr-only">
              <T>Started</T>{" "}
            </span>
            {formatClaimClock(job.startedAt)}
          </span>
          <ArrowRightIcon className="size-3" aria-hidden />
          <span>
            <span className="sr-only">
              <T>Estimated finish</T>{" "}
            </span>
            {formatClaimClock(job.etaAt)} {overdue ? gt`${{ overdue }} overdue` : <T>est.</T>}
          </span>
          <span className="ml-auto text-foreground">
            <T>
              <Var>{formatClaimElapsed(job.startedAt, now)}</Var> elapsed
            </T>
          </span>
        </div>
      </div>
    </div>
  );
}

export function ThreadComputeClaim({
  environmentId,
  threadId,
  onOpenChange,
}: {
  environmentId: EnvironmentId;
  threadId: string;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const { connection } = useEnvironmentConnection(environmentId);
  const [entry] = useComputeClaimSnapshots([environmentId]);
  const rows = useComputeClaimRows(environmentId);
  const jobs = claimsForThread(entry?.snapshot ?? null, threadId, rows);
  // The job can end while the panel is open. Release the row hover lock on unmount.
  if (connection?.phase !== "connected" || !jobs.length) return null;
  return <ActiveClaim jobs={jobs} onOpenChange={onOpenChange} />;
}

function ActiveClaim({
  jobs,
  onOpenChange,
}: {
  jobs: readonly DisplayClaim[];
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const uncertain = jobs.every((job) => job.unconfirmed);
  const label = uncertain ? gt`Past its planned end, may be done` : gt`Compute claim`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the parent hover lock if the live claim disappears while the popup is open.
  useEffect(() => () => onOpenChange?.(false), [onOpenChange]);
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={<Button size="icon-xs-pill" variant="ghost" />}
        aria-label={jobs.length > 1 ? gt`${{ label }} (${{ count: jobs.length }})` : label}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <span className="relative inline-flex items-center justify-center pointer-coarse:absolute pointer-coarse:-inset-1">
          <CpuIcon
            className={
              uncertain ? "size-3.5 text-muted-foreground" : "size-3.5 text-info-foreground"
            }
            aria-hidden
          />
          {jobs.length > 1 && (
            <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-background px-0.5 text-2xs leading-none">
              {jobs.length}
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        width="sm"
        padding="compact"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <div className="max-h-[70dvh] divide-y overflow-y-auto">
          {jobs.map((job) => (
            <div key={claimJobKey(job)} className="py-2 first:pt-0 last:pb-0">
              {jobs.length > 1 && job.what && job.what !== job.owner && (
                <div className="mb-1 text-xs text-muted-foreground wrap-anywhere">{job.owner}</div>
              )}
              <ClaimSummary job={job} />
            </div>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
