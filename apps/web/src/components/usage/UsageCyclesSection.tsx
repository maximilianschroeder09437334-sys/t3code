import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createUsageLimitHistoryAtom,
  usageCycleGroups,
  usageCycleHistoryKey,
  type UsageCycleKind,
  type UsageLimitHistoryEnvironment,
} from "@t3tools/client-runtime/state/usage-limit-history";
import { usageForCycle, usageProviderOfDriver, type UsageCycle } from "@t3tools/shared/usageCycles";
import {
  formatDateTimeShort,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useUsage } from "../../state/usage";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { T, Var, useGT } from "gt-react";

const usageLimitHistoryAtom = createUsageLimitHistoryAtom(serverEnvironment);

const CYCLE_PREVIEW_ROWS = 6;
const USAGE_DAYS = 90;
const KIND_LABEL: Record<UsageCycleKind, string> = {
  weekly: "Weekly",
  session: "5-hour",
  other: "Other",
};

function period(cycle: UsageCycle) {
  const start = formatDateTimeShort(new Date(cycle.startMs).toISOString());
  if (cycle.current) return `${start} · so far`;
  return `${start} – ${formatDateTimeShort(new Date(cycle.endMs).toISOString())}`;
}

export function UsageCyclesSection({
  environments,
  showFiveHour = true,
}: {
  readonly environments: readonly UsageLimitHistoryEnvironment[];
  /** The 5-hour tab shows only while a 5-hour limit is active. */
  readonly showFiveHour?: boolean;
}) {
  const gt = useGT();
  const [pickedKind, setKind] = useState<UsageCycleKind>("weekly");
  const kind = pickedKind === "session" && !showFiveHour ? "weekly" : pickedKind;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // Fixed, so the window keeps one cache key; cycles older than the usage window show no totals.
  const [window] = useState(() => makeWindow(USAGE_DAYS));
  const environmentKey = environments.map(({ environmentId }) => environmentId).join(",");
  const environmentIds = new Set(
    environmentKey === "" ? [] : (environmentKey.split(",") as EnvironmentId[]),
  );
  const { merged } = useUsage(window, environmentIds);
  const { parts, waiting, failed } = useAtomValue(
    usageLimitHistoryAtom(usageCycleHistoryKey(environments)),
  );
  // The server's read time, so render stays pure.
  const nowMs = Math.max(0, ...parts.map(({ history }) => Date.parse(history.readAt) || 0));
  const groups = usageCycleGroups(parts, nowMs).filter((group) => group.kind === kind);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">
          <T>Cycles</T>
        </h2>
        <ToggleGroup
          aria-label={gt`Window kind`}
          variant="segmented"
          value={[kind]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "weekly" || value === "session" || value === "other") setKind(value);
          }}
        >
          {(Object.keys(KIND_LABEL) as UsageCycleKind[])
            .filter((value) => showFiveHour || value !== "session")
            .map((value) => (
              <Toggle key={value} value={value}>
                {KIND_LABEL[value]}
              </Toggle>
            ))}
        </ToggleGroup>
      </div>
      {groups.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {failed
            ? gt`Cycles could not be read.`
            : waiting
              ? gt`Reading cycles…`
              : gt`No cycles recorded for this window kind.`}
        </p>
      ) : (
        groups.map((group) => {
          const open = expanded.has(group.key);
          const shown = open ? group.cycles : group.cycles.slice(0, CYCLE_PREVIEW_ROWS);
          const provider = group.ownsProviderTotals ? usageProviderOfDriver(group.provider) : null;
          return (
            <div key={group.key} className="flex flex-col">
              <div className="truncate border-b border-border py-2 pl-2 text-xs text-muted-foreground">
                {group.title}
              </div>
              {/* Scrolls inside the card, so a narrow tablet keeps every column. */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody>
                    {shown.map((cycle) => {
                      const usage = usageForCycle(cycle, provider, merged.daily, window);
                      return (
                        <tr
                          key={cycle.key}
                          className="border-b border-border/50 text-right whitespace-nowrap text-muted-foreground tabular-nums"
                        >
                          <td className="py-2 pl-2 text-left">{period(cycle)}</td>
                          <td className="py-2 pl-4">
                            <div className="ml-auto flex items-center justify-end gap-2">
                              <div
                                aria-hidden
                                className="h-1.5 w-16 overflow-hidden rounded-full bg-muted"
                              >
                                <div
                                  className="h-full rounded-full bg-primary"
                                  style={{ width: `${cycle.lowestLeftPercent}%` }}
                                />
                              </div>
                              <span className="w-16 text-foreground">
                                {gt`${{ remaining: cycle.lowestLeftPercent }}% left`}
                              </span>
                            </div>
                          </td>
                          <td className="min-w-24 py-2 pl-4">
                            {usage ? formatTokens(usage.totalTokens) : "n/a"}
                          </td>
                          <td className="min-w-28 py-2 pl-4">
                            {usage ? formatUsd(usage.costUsd) : "n/a"}
                          </td>
                          <td className="py-2 pl-4 text-left">{cycle.plan ?? ""}</td>
                          <td className="py-2 pr-2 pl-4 text-left">
                            <div className="flex gap-1">
                              {cycle.planChanged ? (
                                <Badge variant="info" size="sm">
                                  {cycle.previousPlan === undefined
                                    ? gt`plan changed`
                                    : gt`plan changed from ${{ previousPlan: cycle.previousPlan }}`}
                                </Badge>
                              ) : null}
                              {cycle.endedEarly ? (
                                <Badge variant="warning" size="sm">
                                  <T>reset used</T>
                                </Badge>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {group.cycles.length > CYCLE_PREVIEW_ROWS ? (
                <Button
                  className="self-start"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const next = new Set(expanded);
                    if (open) next.delete(group.key);
                    else next.add(group.key);
                    setExpanded(next);
                  }}
                >
                  {open
                    ? gt`Show less`
                    : gt`Show more (${{ value: group.cycles.length - CYCLE_PREVIEW_ROWS }})`}
                </Button>
              ) : null}
            </div>
          );
        })
      )}
      <p className="text-xs text-muted-foreground">
        <T>
          Tokens and API-equivalent cost count whole days, each for the cycle holding its midday,
          over the last <Var>{USAGE_DAYS}</Var> days.
        </T>
      </p>
    </section>
  );
}
