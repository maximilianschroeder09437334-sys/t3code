import { T, useGT } from "gt-react";
import {
  claimsForThread,
  formatClaimResources,
  formatClaimElapsed,
  formatClaimClock,
  formatClaimTimeLeft,
} from "@t3tools/client-runtime/state/compute-claim-view";
import type { ComputeClaimHolder, EnvironmentId } from "@t3tools/contracts";
import { useEffect } from "react";
import { CpuIcon } from "lucide-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentConnection } from "../../state/presentation";
import { useComputeClaimSnapshots } from "../../state/computeClaim";
import { InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export function ClaimSummary({ job }: { job: ComputeClaimHolder }) {
  const gt = useGT();
  const now = Date.parse(useNowMinute() + ":00Z");
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="font-medium wrap-anywhere">{job.owner}</div>
      {job.what && <div className="text-muted-foreground wrap-anywhere">{job.what}</div>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs tabular-nums [&_dt]:text-muted-foreground [&_dd]:text-right">
        <dt>
          <T>Resources</T>
        </dt>
        <dd>{formatClaimResources(job)}</dd>
        <dt>
          <T>Started</T>
        </dt>
        <dd>{formatClaimClock(job.startedAt)}</dd>
        <dt>
          <T>Running for</T>
        </dt>
        <dd>{formatClaimElapsed(job.startedAt, now)}</dd>
        <dt>
          <T>Estimated finish</T>
        </dt>
        <dd>
          {formatClaimClock(job.etaAt)} ·{" "}
          {job.etaAt <= now ? "overdue" : formatClaimTimeLeft(job.etaAt, now) + " left"}
        </dd>
        <dt>
          <T>Progress</T>
        </dt>
        <dd>{job.progress === undefined ? gt`Not reported` : job.progress + "%"}</dd>
      </dl>
      {job.progress !== undefined && (
        <progress
          aria-label={gt`Job progress`}
          max={100}
          value={job.progress}
          className="h-1.5 w-full accent-primary"
        />
      )}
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
  onOpenChange: (open: boolean) => void;
}) {
  const { connection } = useEnvironmentConnection(environmentId);
  const [entry] = useComputeClaimSnapshots([environmentId]);
  const jobs = claimsForThread(entry?.snapshot ?? null, threadId);
  // The job can end while the panel is open. Release the row hover lock on unmount.
  if (connection?.phase !== "connected" || !jobs.length) return null;
  return <ActiveClaim jobs={jobs} onOpenChange={onOpenChange} />;
}

function ActiveClaim({
  jobs,
  onOpenChange,
}: {
  jobs: readonly ComputeClaimHolder[];
  onOpenChange: (open: boolean) => void;
}) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the parent hover lock if the live claim disappears while the popup is open.
  useEffect(() => () => onOpenChange(false), [onOpenChange]);
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={<InlineButton className="mx-1" />}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <span className="inline-flex items-center gap-1 rounded bg-info/10 px-1.5 py-0.5 text-xs leading-3 text-foreground">
          <CpuIcon className="size-3" aria-hidden="true" />
          <T>Compute claim</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        className="w-[min(22rem,calc(100vw-2rem))]"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <div className="max-h-[70dvh] divide-y overflow-y-auto px-3">
          {jobs.map((job) => (
            <div key={job.owner} className="py-3">
              <ClaimSummary job={job} />
            </div>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
