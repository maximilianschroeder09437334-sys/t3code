import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import {
  createUsageLimitHistoryAtom,
  USAGE_LIMIT_HISTORY_PREVIEW_ROWS,
  usageLimitHistoryGroups,
  usageLimitHistoryKey,
  type UsageLimitHistoryEnvironment,
} from "@t3tools/client-runtime/state/usage-limit-history";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { serverEnvironment } from "../../state/server";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { T, useGT } from "gt-react";

const usageLimitHistoryAtom = createUsageLimitHistoryAtom(serverEnvironment);

export function UsageLimitHistorySection({
  window,
  environments,
}: {
  readonly window: UsageSummaryInput;
  readonly environments: readonly UsageLimitHistoryEnvironment[];
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const { parts, waiting, failed } = useAtomValue(
    usageLimitHistoryAtom(usageLimitHistoryKey(environments, window)),
  );
  const groups = usageLimitHistoryGroups(parts);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-foreground">
        <T>Limit history</T>
      </h2>
      {groups.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {failed
            ? gt`Limit history could not be read.`
            : waiting
              ? gt`Reading limit history…`
              : gt`No limit changes recorded in this window.`}
        </p>
      ) : (
        groups.map((group) => {
          const open = expanded.has(group.key);
          const shown = open
            ? group.entries
            : group.entries.slice(0, USAGE_LIMIT_HISTORY_PREVIEW_ROWS);
          return (
            <div key={group.key} className="flex flex-col">
              <div className="truncate border-b border-border py-2 pl-2 text-xs text-muted-foreground">
                {group.title}
              </div>
              {/* Scrolls inside the card, so a narrow tablet keeps every column. */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody>
                    {shown.map((entry) => (
                      <tr
                        key={`${entry.recordedAt}:${entry.leftPercent}`}
                        className="border-b border-border/50 text-right whitespace-nowrap text-muted-foreground tabular-nums"
                      >
                        <td className="py-2 pl-2 text-left">
                          {formatDateTimeShort(entry.recordedAt)}
                        </td>
                        <td className="hidden py-2 pl-4 text-left sm:table-cell">
                          {entry.plan ?? ""}
                        </td>
                        <td className="py-2 pl-4 text-foreground">
                          {gt`${{ remaining: entry.leftPercent }}% left`}
                        </td>
                        <td className="py-2 pl-4">
                          {entry.resetsAt === undefined
                            ? ""
                            : `resets ${formatDateTimeShort(entry.resetsAt)}`}
                        </td>
                        <td className="w-px py-2 pr-2 pl-4 text-right">
                          {entry.earlyReset ? (
                            <Badge variant="warning" size="sm">
                              <T>early reset</T>
                            </Badge>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {group.entries.length > USAGE_LIMIT_HISTORY_PREVIEW_ROWS ? (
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
                    : gt`Show more (${{ value: group.entries.length - USAGE_LIMIT_HISTORY_PREVIEW_ROWS }})`}
                </Button>
              ) : null}
            </div>
          );
        })
      )}
    </section>
  );
}
