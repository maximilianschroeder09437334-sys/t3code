import { ClaimSummary } from "./ThreadComputeClaim";
import {
  claimJobKey,
  claimOverdueBy,
  formatClaimClock,
  formatClaimTimeLeft,
  pickComputeClaimIndicator,
  displayClaims,
  runningClaims,
} from "@t3tools/client-runtime/state/compute-claim-view";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ComputeClaimSnapshot, ComputeClaimStopMode } from "@t3tools/contracts/computeClaim";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CpuIcon } from "lucide-react";
import { useState } from "react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useConnectedEnvironmentIds, useEnvironment } from "../../state/environments";
import {
  setComputeGaming,
  stopComputeClaim,
  useComputeClaimSnapshots,
} from "../../state/computeClaim";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { T, Var, useGT } from "gt-react";

const HOUR_MS = 3_600_000;
const GAMING_PRESETS_HOURS = [1, 2, 4] as const;

function ClaimDetails(props: {
  readonly environmentId: EnvironmentId;
  readonly selected: boolean;
  readonly snapshot: ComputeClaimSnapshot;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const { queue, gaming, stopRequest } = props.snapshot;
  const machine = useEnvironment(props.environmentId)?.label ?? props.environmentId;
  const jobs = displayClaims(props.snapshot);
  const busy = runningClaims(props.snapshot).length > 0;
  const held = gaming.enabled || stopRequest !== null;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    action()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : gt`Failed`))
      .finally(() => setPending(false));
  };
  // A job without a thread, or an older server, can leave a listed job without the message.
  const stop = (mode: ComputeClaimStopMode) =>
    run(async () => {
      const result = await stopComputeClaim(props.environmentId, mode);
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      const names = runningClaims(props.snapshot)
        .filter((job) => !job.threadId || !result.value.notifiedThreadIds.includes(job.threadId))
        .map((job) => job.what || job.owner)
        .join(", ");
      if (names) setError(gt`No Stop message confirmed for: ${{ names }}`);
    });
  return (
    <div role="group" aria-label={machine} className="flex flex-col gap-3 p-3 text-sm">
      <div className="font-medium wrap-anywhere">{machine}</div>
      {jobs.length > 0 && (
        <div className="divide-y">
          {jobs.map((job) => (
            <div key={claimJobKey(job)} className="py-2 first:pt-0">
              {job.what && job.what !== job.owner && (
                <span className="text-muted-foreground wrap-anywhere">{job.owner}</span>
              )}
              <ClaimSummary job={job} />
            </div>
          ))}
        </div>
      )}
      {!busy && !held && props.selected && (
        <p className="text-muted-foreground">
          <T>Compute is free right now.</T>
        </p>
      )}
      {busy && (
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground">
            {queue.length === 0
              ? gt`Nothing queued after it`
              : gt`${{ count: queue.length }} queued after it: ${{ names: queue.map((waiter) => waiter.owner).join(", ") }}`}
          </span>
          <Button
            size="sm"
            aria-label={gt`Stop now · ${{ machine }}`}
            variant="destructive-outline"
            disabled={pending}
            onClick={() => stop("now")}
          >
            <T>Stop now</T>
          </Button>
          <Button
            size="sm"
            aria-label={gt`Stop after next save point · ${{ machine }}`}
            variant="outline"
            disabled={pending}
            onClick={() => stop("after-save-point")}
          >
            <T>Stop after next save point</T>
          </Button>
          <p className="text-xs text-muted-foreground">
            <T>
              T3 messages the claiming and queued threads and names any job it could not confirm.
              New claims wait at least 30 minutes.
            </T>
          </p>
        </div>
      )}
      {stopRequest !== null ? (
        <p className="text-xs text-muted-foreground">
          <T>
            New claims start no earlier than <Var>{formatClaimClock(stopRequest.holdUntil)}</Var>.
          </T>
        </p>
      ) : null}
      <div
        className={
          props.selected || busy || held ? "flex flex-col gap-1.5 border-t pt-3" : "hidden"
        }
      >
        <label className="flex items-center justify-between gap-3">
          <span className="font-medium">
            <T>No compute (gaming)</T>
          </span>
          <Switch
            checked={gaming.enabled}
            disabled={pending}
            onCheckedChange={(checked) => run(() => setComputeGaming(props.environmentId, checked))}
            aria-label={gt`No compute (gaming) · ${{ machine }}`}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {gaming.enabled
            ? gaming.until === null
              ? gt`The running claim finishes, nothing new starts until you switch this off.`
              : gt`The running claim finishes, nothing new starts until ${{ time: formatClaimClock(gaming.until) }}.`
            : gt`The running claim finishes, then nothing new starts. Pick how long:`}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {GAMING_PRESETS_HOURS.map((hours) => (
            <Button
              key={hours}
              size="xs"
              variant="outline"
              disabled={pending}
              onClick={() =>
                run(() =>
                  setComputeGaming(props.environmentId, true, props.nowMs + hours * HOUR_MS),
                )
              }
            >
              {gt`${{ hours }} h`}
            </Button>
          ))}
        </div>
      </div>
      {error === null ? null : <p className="text-xs text-destructive-foreground">{error}</p>}
    </div>
  );
}

/**
 * Home header icon for the machine's compute claim: who holds it, how long it still runs and how
 * many wait, with Stop now, Stop after next save point and the gaming window in its popover.
 * Hidden until the claim file has been read, so a machine without the claim tool shows nothing.
 */
export function ComputeClaimIndicator(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}) {
  const gt = useGT();
  const connected = useConnectedEnvironmentIds();
  const ids = props.environmentIds.filter((id) => connected.includes(id));
  const snapshots = useComputeClaimSnapshots(ids);
  const minute = useNowMinute();
  const nowMs = Date.parse(`${minute}:00Z`);
  const ready = snapshots.flatMap(({ environmentId, snapshot }) =>
    snapshot?.state === "ok" ? [{ environmentId, snapshot }] : [],
  );
  const shown = pickComputeClaimIndicator(ready) ?? ready[0];
  if (!shown) return null;
  const others = ready.filter(
    ({ environmentId, snapshot }) =>
      environmentId !== shown.environmentId &&
      (runningClaims(snapshot).length ||
        snapshot.overdue?.length ||
        snapshot.gaming.enabled ||
        snapshot.stopRequest),
  );
  const groups = [shown, ...others];
  const jobs = groups.flatMap(({ snapshot }) => runningClaims(snapshot));
  const claim = jobs.toSorted((a, b) => a.etaAt - b.etaAt)[0] ?? null;
  const { gaming, stopRequest } = shown.snapshot;
  const count = groups.reduce(
    (sum, { snapshot }) => sum + (runningClaims(snapshot).length ? snapshot.queue.length : 0),
    0,
  );
  const overdue = claim && claimOverdueBy(claim.etaAt, nowMs);
  // The time belongs to the earliest job, so only that one is named.
  const owner = claim && jobs.length > 1 ? `${claim.owner} (+${jobs.length - 1})` : claim?.owner;
  const time = overdue
    ? gt`${{ overdue }} overdue`
    : claim
      ? formatClaimTimeLeft(claim.etaAt, nowMs)
      : "";
  const label =
    claim === null
      ? gaming.enabled
        ? gt`Compute blocked for gaming`
        : stopRequest
          ? gt`New compute on hold`
          : gt`Compute is free`
      : overdue
        ? gt`Compute claim: ${{ owner }}, ${{ overdue }} overdue, ${{ count }} queued`
        : gt`Compute claim: ${{ owner }}, ${{ left: time }} left, ${{ count }} queued`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="sm-pill" variant="secondary" className="h-10 sm:h-7" aria-label={label} />
        }
      >
        <CpuIcon
          className={
            claim === null && !gaming.enabled && !stopRequest
              ? "size-3.5 text-muted-foreground"
              : "size-3.5"
          }
          aria-hidden="true"
        />
        {claim !== null ? (
          <span className="tabular-nums max-sm:sr-only">
            {time}
            {count > 0 ? <span className="text-muted-foreground"> +{count}</span> : null}
          </span>
        ) : gaming.enabled ? (
          <span className="max-sm:sr-only">
            <T>Gaming</T>
          </span>
        ) : stopRequest ? (
          <span className="max-sm:sr-only">
            <T>On hold</T>
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-[min(22rem,calc(100vw-2rem))]">
        <div className="divide-y">
          {groups.map(({ environmentId, snapshot }) => (
            <ClaimDetails
              key={environmentId}
              environmentId={environmentId}
              selected={environmentId === shown.environmentId}
              snapshot={snapshot}
              nowMs={nowMs}
            />
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
