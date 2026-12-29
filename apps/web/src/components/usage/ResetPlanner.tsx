import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  canPlanResetAt,
  formatPacePerHour,
  formatResetStamp,
  resetMarkerTime,
  type LimitAccount,
  midwayResetAt,
  plannedResetAt,
  plannedResetPace,
  earlyResetAt,
  RESET_PACE_LABEL,
  RESET_PACE_MEANING,
  RESET_PLAN_PRESET_HOURS,
  resetCreditExpiryMs,
  resetPlanAt,
  resetPlanTargetWindow,
  usableResetCredits,
} from "@t3tools/shared/usageLimits";
import { announcedResetLabel, resetCreditsNote } from "@t3tools/shared/usageLimitsCopy";
import { providerClients } from "../settings/providerDriverMeta";
import { useId, useState } from "react";
import { Button } from "../ui/button";
import { DateTimeFields } from "../ui/date-time-fields";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useResetPlan } from "./UsageLimits";
import { msg, T, useGT, Var } from "gt-react";
import { m } from "~/i18n/messages";

const HOUR = 3_600_000;

/** Picks which reset credit will be used and when; it only moves the planned reset marker, T3 never redeems it. */
export function ResetPlanner({
  account,
  now,
}: {
  readonly account: LimitAccount;
  readonly now: number;
}) {
  const redeem = account.redeem;
  const windows = account.limits.windows.filter(
    (window): window is ServerProviderUsageWindow & { resetsAt: string } =>
      window.kind === "weekly" && window.resetsAt !== undefined,
  );
  if (!redeem || windows.length === 0) return null;
  return (
    <ResetPlannerBody
      account={account}
      environmentId={redeem.environmentId}
      windows={windows}
      now={now}
    />
  );
}

function ResetPlannerBody({
  account,
  environmentId,
  windows,
  now,
}: {
  readonly account: LimitAccount;
  readonly environmentId: Parameters<typeof useResetPlan>[0];
  readonly windows: ReadonlyArray<ServerProviderUsageWindow & { resetsAt: string }>;
  readonly now: number;
}) {
  const gt = useGT();
  const headingId = useId();
  const { plan, supported, canWrite, busy, failed, save } = useResetPlan(
    environmentId,
    account.key,
  );
  const credits = account.limits.resetCredits;
  // A saved plan keeps its marker; only a confirmed, unexpired credit can be planned with.
  const usable = usableResetCredits(credits, now);
  const options = usable?.options?.filter((option) => option.availableCount > 0) ?? [];
  const [pickedCreditId, setPickedCreditId] = useState<string | null>(null);
  const [customTime, setCustomTime] = useState("");
  if (!credits || credits.availableCount === 0 || !supported) return null;

  const creditId =
    pickedCreditId ?? (options.length > 1 ? undefined : (options[0]?.creditId ?? undefined));
  // A Weekly reset plans the weekly bar and a Fable reset the Fable bar.
  const target = usable ? resetPlanTargetWindow(usable, creditId, windows) : null;
  const planWindow = resetPlanTargetWindow(credits, plan?.creditId, windows);
  const plannedAt = planWindow ? plannedResetAt(planWindow, plan, now, credits) : null;
  const planLabel =
    plannedAt === null
      ? ""
      : account.driver === "codex"
        ? resetMarkerTime(plannedAt)
        : formatResetStamp(plannedAt);
  const targetAt = planWindow ? earlyResetAt(planWindow, now, plannedAt) : null;
  const pace = planWindow && targetAt !== null ? plannedResetPace(planWindow, targetAt, now) : null;
  const note = resetCreditsNote(credits, m);
  if (!usable && !note && plannedAt === null) return null;
  const expiresAt = resetCreditExpiryMs(usable, creditId);
  const midway = target ? midwayResetAt(target, expiresAt, now) : null;
  const latest =
    target === null ? null : Math.min(Date.parse(target.resetsAt), expiresAt ?? Number.MAX_VALUE);
  const needsCredit = options.length > 1 && creditId === undefined;
  const canPlanAt = (atMs: number) =>
    target !== null && canPlanResetAt(target, atMs, now, expiresAt);
  const planFor = async (atMs: number) => {
    if (target === null) return;
    const saved = await save(resetPlanAt(target, atMs, creditId));
    if (saved) {
      toastManager.add({
        type: "success",
        title: m(msg`Reset scheduled for ${{ resetStamp: formatResetStamp(atMs) }}.`),
        // The board post is best effort on the server, so this does not promise delivery.
        description: m(msg("A note goes to the agents' board.")),
      });
    }
  };
  const customMs = customTime === "" ? Number.NaN : Date.parse(customTime);
  const disabled = busy || !canWrite;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-1.5 text-xs text-muted-foreground"
    >
      <h3 id={headingId} className="font-medium text-foreground">
        {providerClients.get(account.driver)?.label ?? account.driver} · <T>Plan reset</T>
      </h3>
      {plannedAt !== null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular-nums">
            <T>
              Reset planned <Var>{planLabel}</Var>
            </T>
            {targetAt !== null && targetAt !== plannedAt ? (
              <>
                <br />
                {announcedResetLabel(targetAt, m)}
              </>
            ) : null}
            {pace
              ? gt` · ${{ pacePerHour: formatPacePerHour(pace.ratePerHour) }} to the reset`
              : ""}
          </span>
          {pace?.status ? (
            <Tooltip>
              <TooltipTrigger render={<span className="font-medium text-foreground" />}>
                {RESET_PACE_LABEL[pace.status]}
              </TooltipTrigger>
              <TooltipPopup side="top">{RESET_PACE_MEANING[pace.status]}</TooltipPopup>
            </Tooltip>
          ) : null}
          <Button size="xs" variant="outline" disabled={disabled} onClick={() => void save(null)}>
            <T>Clear</T>
          </Button>
        </div>
      ) : null}
      {midway !== null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            <T>
              Suggested: <Var>{formatResetStamp(midway)}</Var>, midway through the period
            </T>
            {expiresAt !== null && midway === expiresAt ? gt` (the credit expires then)` : ""}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || needsCredit}
            onClick={() => void planFor(midway)}
          >
            <T>Use suggestion</T>
          </Button>
        </div>
      ) : null}
      {options.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {options.map((option) => (
            <Button
              key={option.creditId}
              size="xs"
              variant={creditId === option.creditId ? "default" : "outline"}
              onClick={() => setPickedCreditId(option.creditId)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      {note ? <span>{note}</span> : null}
      {usable ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {RESET_PLAN_PRESET_HOURS.map((hours) => (
            <Button
              key={hours}
              size="xs"
              variant="outline"
              disabled={disabled || needsCredit || !canPlanAt(now + hours * HOUR)}
              onClick={() => void planFor(Date.now() + hours * HOUR)}
            >
              in {hours} h
            </Button>
          ))}
          <DateTimeFields
            size="xs"
            dateLabel={gt`Planned reset date`}
            timeLabel={gt`Planned reset time`}
            className="w-64 max-w-full"
            min={new Date(now)}
            {...(latest === null ? {} : { max: new Date(latest) })}
            value={customTime}
            onChange={setCustomTime}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || needsCredit || !canPlanAt(customMs)}
            onClick={() => void planFor(customMs)}
          >
            <T>Confirm</T>
          </Button>
        </div>
      ) : null}
      {failed ? (
        <span className="text-destructive">
          <T>Could not save the plan.</T>
        </span>
      ) : null}
      <span>
        <T>Only moves the planned reset marker; nothing is redeemed until you use a credit.</T>
      </span>
    </section>
  );
}
