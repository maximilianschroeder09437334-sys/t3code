import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  canPlanResetAt,
  type LimitAccount,
  plannedPaceOf,
  plannedPaceRemainingPercent,
  plannedResetAt,
  RESET_PLAN_PRESET_HOURS,
  resetPlanAt,
  suggestedPlannedAt,
  suggestedResetCredits,
} from "@t3tools/shared/usageLimits";
import { useState } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { PaceIcon, useResetPlan } from "./UsageLimits";

const HOUR = 3_600_000;

function toLocalInputValue(ms: number): string {
  const date = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

/** Picks which reset credit will be used and when; it only moves the planned pace line, T3 never redeems it. */
export function ResetPlanner({
  account,
  now,
}: {
  readonly account: LimitAccount;
  readonly now: number;
}) {
  const redeem = account.redeem;
  const weekly = account.limits.windows.find(
    (window): window is ServerProviderUsageWindow & { resetsAt: string } =>
      window.kind === "weekly" && window.resetsAt !== undefined,
  );
  if (!redeem || !weekly) return null;
  return (
    <ResetPlannerBody
      account={account}
      environmentId={redeem.environmentId}
      weekly={weekly}
      now={now}
    />
  );
}

function ResetPlannerBody({
  account,
  environmentId,
  weekly,
  now,
}: {
  readonly account: LimitAccount;
  readonly environmentId: Parameters<typeof useResetPlan>[0];
  readonly weekly: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { plan, supported, canWrite, busy, failed, save } = useResetPlan(
    environmentId,
    account.key,
  );
  const credits = account.limits.resetCredits;
  const options = credits?.options?.filter((option) => option.availableCount > 0) ?? [];
  const suggestions = suggestedResetCredits(credits, weekly, now);
  const [pickedCreditId, setPickedCreditId] = useState<string | null>(null);
  const [customTime, setCustomTime] = useState("");
  if (!credits || credits.availableCount === 0 || !supported) return null;

  const plannedAt = plannedResetAt(weekly, plan, now);
  const creditId =
    pickedCreditId ?? (options.length > 1 ? undefined : (options[0]?.creditId ?? undefined));
  const creditLabel = (id: string | undefined) =>
    id === undefined
      ? null
      : (credits.options?.find((option) => option.creditId === id)?.label ?? null);
  const plannedPace = plannedAt === null ? null : plannedPaceOf(weekly, plannedAt, now);
  const plannedLeft =
    plannedAt === null ? null : plannedPaceRemainingPercent(weekly, plannedAt, now);
  const planFor = (atMs: number, id: string | undefined) => save(resetPlanAt(weekly, atMs, id));
  const customMs = customTime === "" ? Number.NaN : Date.parse(customTime);
  const disabled = busy || !canWrite;

  return (
    <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Plan reset</span>
      {plannedAt !== null && plan ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular-nums">
            Use {creditLabel(plan.creditId) ?? "a credit"} at{" "}
            {formatUpcomingTimestamp(plan.plannedAt, timestampFormat, now)}
            {plannedLeft === null ? "" : ` · planned pace ${plannedLeft}% left by now`}
          </span>
          {plannedPace ? <PaceIcon pace={plannedPace} /> : null}
          <Button size="xs" variant="outline" disabled={disabled} onClick={() => void save(null)}>
            Clear
          </Button>
        </div>
      ) : null}
      {suggestions
        .filter((suggestion) => plannedAt === null || suggestion.creditId !== plan?.creditId)
        .map((suggestion) => {
          const at = suggestedPlannedAt(suggestion, weekly, now);
          return (
            <div
              key={suggestion.creditId ?? "next"}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <span>
                Suggested: {creditLabel(suggestion.creditId) ?? "credit"} expires{" "}
                {formatUpcomingTimestamp(suggestion.expiresAt, timestampFormat, now)}
              </span>
              {at === null ? null : (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void planFor(Date.parse(at), suggestion.creditId)}
                >
                  Confirm
                </Button>
              )}
            </div>
          );
        })}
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
      <div className="flex flex-wrap items-center gap-1.5">
        {RESET_PLAN_PRESET_HOURS.map((hours) => (
          <Button
            key={hours}
            size="xs"
            variant="outline"
            disabled={
              disabled ||
              (options.length > 1 && creditId === undefined) ||
              !canPlanResetAt(weekly, now + hours * HOUR, now)
            }
            onClick={() => void planFor(Date.now() + hours * HOUR, creditId)}
          >
            in {hours} h
          </Button>
        ))}
        <Input
          type="datetime-local"
          size="compact"
          aria-label="Planned reset time"
          className="w-44"
          min={toLocalInputValue(now)}
          {...(weekly.resetsAt === undefined
            ? {}
            : { max: toLocalInputValue(Date.parse(weekly.resetsAt)) })}
          value={customTime}
          onChange={(event) => setCustomTime(event.target.value)}
        />
        <Button
          size="xs"
          variant="outline"
          disabled={
            disabled ||
            !canPlanResetAt(weekly, customMs, now) ||
            (options.length > 1 && creditId === undefined)
          }
          onClick={() => void planFor(customMs, creditId)}
        >
          Confirm
        </Button>
      </div>
      {failed ? <span className="text-destructive">Could not save the plan.</span> : null}
      <span>Only moves the planned pace line; nothing is redeemed until you use a credit.</span>
    </div>
  );
}
