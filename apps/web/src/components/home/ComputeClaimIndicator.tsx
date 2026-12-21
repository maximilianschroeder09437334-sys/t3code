import {
  formatClaimClock,
  formatClaimTimeLeft,
  pickComputeClaimIndicator,
} from "@t3tools/client-runtime/state/compute-claim-view";
import type { ComputeClaimSnapshot, EnvironmentId } from "@t3tools/contracts";
import { CpuIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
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
  readonly snapshot: ComputeClaimSnapshot;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const { claim, queue, gaming, stopRequest } = props.snapshot;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    action()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : gt`Failed`))
      .finally(() => setPending(false));
  };
  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      {claim === null ? (
        <p className="text-muted-foreground">
          <T>Compute is free right now.</T>
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <span className="font-medium">{claim.owner}</span>
          {claim.what !== "" ? <span className="text-muted-foreground">{claim.what}</span> : null}
          <span className="tabular-nums">
            <T>
              Runs another <Var>{formatClaimTimeLeft(claim.etaAt, props.nowMs)}</Var> (until{" "}
              <Var>{formatClaimClock(claim.etaAt)}</Var>)
            </T>
          </span>
          <span className="text-muted-foreground">
            {queue.length === 0
              ? gt`Nothing queued after it`
              : gt`${{ count: queue.length }} queued after it: ${{ names: queue.map((waiter) => waiter.owner).join(", ") }}`}
          </span>
        </div>
      )}
      {claim !== null ? (
        <div className="flex flex-col gap-1.5">
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={pending}
            onClick={() => run(() => stopComputeClaim(props.environmentId, "now"))}
          >
            <T>Stop now</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => run(() => stopComputeClaim(props.environmentId, "after-save-point"))}
          >
            <T>Stop after next save point</T>
          </Button>
          <p className="text-xs text-muted-foreground">
            <T>
              The claiming thread and every queued thread get a message. New claims wait at least 30
              minutes.
            </T>
          </p>
        </div>
      ) : null}
      {stopRequest !== null ? (
        <p className="text-xs text-muted-foreground">
          <T>
            Stop sent. New claims start no earlier than{" "}
            <Var>{formatClaimClock(stopRequest.holdUntil)}</Var>.
          </T>
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5 border-t pt-3">
        <label className="flex items-center justify-between gap-3">
          <span className="font-medium">
            <T>No compute (gaming)</T>
          </span>
          <Switch
            checked={gaming.enabled}
            disabled={pending}
            onCheckedChange={(checked) => run(() => setComputeGaming(props.environmentId, checked))}
            aria-label={gt`No compute (gaming)`}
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
  const snapshots = useComputeClaimSnapshots(props.environmentIds);
  const minute = useNowMinute();
  const nowMs = Date.parse(`${minute}:00Z`);
  const indicator = pickComputeClaimIndicator(snapshots);
  const fallback = snapshots.find(({ snapshot }) => snapshot?.state === "ok");
  const shown =
    indicator ??
    (fallback?.snapshot
      ? { environmentId: fallback.environmentId, snapshot: fallback.snapshot }
      : null);
  if (shown === null) return null;
  const { claim, queue, gaming } = shown.snapshot;
  const label =
    claim === null
      ? gaming.enabled
        ? gt`Compute blocked for gaming`
        : gt`Compute is free`
      : gt`Compute claim: ${{ owner: claim.owner }}, ${{ left: formatClaimTimeLeft(claim.etaAt, nowMs) }} left, ${{ count: queue.length }} queued`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="sm-pill" variant="secondary" className="h-10 sm:h-7" aria-label={label} />
        }
      >
        <CpuIcon
          className={
            claim === null && !gaming.enabled ? "size-3.5 text-muted-foreground" : "size-3.5"
          }
          aria-hidden="true"
        />
        {claim !== null ? (
          <span className="tabular-nums max-sm:sr-only">
            {formatClaimTimeLeft(claim.etaAt, nowMs)}
            {queue.length > 0 ? (
              <span className="text-muted-foreground"> +{queue.length}</span>
            ) : null}
          </span>
        ) : gaming.enabled ? (
          <span className="max-sm:sr-only">
            <T>Gaming</T>
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-[min(22rem,calc(100vw-2rem))]">
        <ClaimDetails environmentId={shown.environmentId} snapshot={shown.snapshot} nowMs={nowMs} />
      </PopoverPopup>
    </Popover>
  );
}
