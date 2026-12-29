import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import {
  CHAT_USAGE_PREVIEW_ROWS,
  chatUsageHint,
  chatUsageKey,
  chatUsageRows,
  createChatUsageAtom,
  type ChatUsageEnvironment,
} from "@t3tools/client-runtime/state/chat-usage";
import { formatCount, formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { UsageBudget } from "./UsageBudget";
import { T, useGT, useMessages } from "gt-react";

const chatUsageAtom = createChatUsageAtom(serverEnvironment);

export function ChatUsageSection({
  window,
  environments,
}: {
  readonly window: UsageSummaryInput;
  readonly environments: readonly ChatUsageEnvironment[];
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const [by, setBy] = useState<"chat" | "project">("chat");
  const [expanded, setExpanded] = useState(false);
  const { parts, waiting, failed } = useAtomValue(
    chatUsageAtom(chatUsageKey(environments, window)),
  );
  const rows = chatUsageRows(parts, by, resolveMessage);
  const hint = chatUsageHint(parts, resolveMessage);
  const shown = expanded ? rows : rows.slice(0, CHAT_USAGE_PREVIEW_ROWS);
  const priced = rows.some((row) => row.totals.costUsd !== undefined);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">
          <T>Usage by</T>
        </h2>
        <ToggleGroup
          aria-label={gt`Usage by chat or project`}
          variant="segmented"
          value={[by]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "chat" || value === "project") {
              setBy(value);
              setExpanded(false);
            }
          }}
        >
          <Toggle value="chat">
            <T>Chat</T>
          </Toggle>
          <Toggle value="project">
            <T>Project</T>
          </Toggle>
        </ToggleGroup>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-right text-xs text-muted-foreground">
            <th className="w-full py-2 pl-2 text-left font-normal">
              {by === "chat" ? gt`Chat` : gt`Project`}
            </th>
            <th className="hidden py-2 pl-6 font-normal sm:table-cell">
              <T>Turns</T>
            </th>
            <th className={priced ? "py-2 pl-6 font-normal" : "py-2 pr-2 pl-6 font-normal"}>
              <T>Tokens</T>
            </th>
            {priced ? <th className="py-2 pr-2 pl-6 font-normal">{gt`Cost`}</th> : null}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 ? (
            <tr>
              <td colSpan={priced ? 4 : 3} className="py-6 text-center text-muted-foreground">
                {failed
                  ? gt`Chat usage could not be read.`
                  : waiting
                    ? gt`Reading chat usage…`
                    : gt`No chat activity in this window.`}
              </td>
            </tr>
          ) : (
            shown.map((row) => (
              <tr
                key={row.key}
                className="border-b border-border/50 text-right whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:bg-muted/50"
              >
                <td className="max-w-0 py-2.5 pl-2 text-left whitespace-normal">
                  <div
                    className={
                      row.deleted ? "truncate text-muted-foreground" : "truncate text-foreground"
                    }
                  >
                    {row.title}
                  </div>
                  {row.detail === "" && !row.deleted ? null : (
                    <div className="truncate text-xs text-muted-foreground">
                      {[row.detail, row.deleted ? "deleted" : ""].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  {row.budget === null ? null : (
                    <div className="mt-1 whitespace-normal">
                      <UsageBudget {...row.budget} offerSet={row.budget.scope === "project"} />
                    </div>
                  )}
                </td>
                <td className="hidden py-2.5 pl-6 sm:table-cell">
                  {row.other ? "" : formatCount(row.totals.turns)}
                </td>
                <td className={priced ? "py-2.5 pl-6" : "py-2.5 pr-2 pl-6 text-foreground"}>
                  {formatTokens(row.totals.totalTokens)}
                </td>
                {priced ? (
                  <td className="py-2.5 pr-2 pl-6 text-foreground">
                    {row.totals.costUsd === undefined ? "" : formatUsd(row.totals.costUsd)}
                    {row.share === null ? null : (
                      <div className="text-xs text-muted-foreground">
                        {formatPercent(row.share)}
                      </div>
                    )}
                  </td>
                ) : null}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {hint === null || by !== "chat" ? null : (
        <p className="text-xs text-muted-foreground">{hint}</p>
      )}
      {rows.length > CHAT_USAGE_PREVIEW_ROWS ? (
        <Button
          className="self-start"
          size="sm"
          variant="ghost"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? gt`Show less`
            : gt`Show more (${{ value: rows.length - CHAT_USAGE_PREVIEW_ROWS }})`}
        </Button>
      ) : null}
    </section>
  );
}
