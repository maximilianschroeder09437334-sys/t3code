import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import {
  budgetStatus,
  parseTokenLimit,
  tokenLimitInputText,
  USAGE_BUDGET_PRESETS,
  type UsageBudgetScope,
  usageBudgetInput,
  usageBudgetKey,
  usageBudgetTotal,
} from "@t3tools/shared/usageBudget";
import { formatTokens } from "@t3tools/shared/usageFormat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/** The server keeps budgets for every device; they only warn and never block a turn. */
function useUsageBudget(environmentId: EnvironmentId, scope: UsageBudgetScope, id: string) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = usageBudgetKey(scope, id);

  const save = async (limitTokens: number | null) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
    setBusy(true);
    setFailed(false);
    const result = await update({
      environmentId,
      input: {
        patch: { usageBudgets: { [key]: limitTokens === null ? null : { limitTokens } } },
      },
    });
    setBusy(false);
    setFailed(result._tag !== "Success");
    return result._tag === "Success";
  };

  return {
    limit: (settings?.usageBudgets ?? {})[key]?.limitTokens ?? null,
    supported: config?.environment.capabilities.usageBudgets === true,
    canWrite,
    busy,
    failed,
    save,
  };
}

/** The budget bar and its actions, or just "Set budget" when none is set. Renders nothing on a server without budgets. */
export function UsageBudget({
  environmentId,
  scope,
  id,
  offerSet = true,
}: {
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  /** Show "Set budget" while none is set; a list row offers it only where it already has a bar. */
  readonly offerSet?: boolean;
}) {
  const { limit, supported, canWrite, busy, failed, save } = useUsageBudget(
    environmentId,
    scope,
    id,
  );
  const [editing, setEditing] = useState(false);
  if (!supported || (limit === null && !(canWrite && offerSet))) return null;
  const noun = scope === "thread" ? "budget" : "7-day budget";

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {limit === null ? null : (
        <BudgetMeter environmentId={environmentId} scope={scope} id={id} limit={limit} />
      )}
      {editing ? (
        <BudgetEditor
          initial={limit}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={async (next) => {
            if (await save(next)) setEditing(false);
          }}
        />
      ) : canWrite ? (
        <div className="flex items-center gap-1">
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => setEditing(true)}>
            {limit === null ? `Set ${noun}` : "Change"}
          </Button>
          {limit === null ? null : (
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void save(null)}>
              Clear
            </Button>
          )}
        </div>
      ) : null}
      {failed ? (
        <span className="text-xs text-error-foreground">Could not save the budget.</span>
      ) : null}
    </div>
  );
}

function BudgetMeter({
  environmentId,
  scope,
  id,
  limit,
}: {
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  readonly limit: number;
}) {
  const nowMinute = useNowMinute();
  const usage = useAtomValue(
    serverEnvironment.chatUsage({
      environmentId,
      input: usageBudgetInput(scope, id, Date.parse(`${nowMinute}:00Z`)),
    }),
  );
  const read = AsyncResult.getOrElse(usage, () => null);
  const total = read === null ? null : usageBudgetTotal(read, scope, id);
  const status = total === null ? null : budgetStatus(total, limit);
  const tone = status?.level === "over" ? "error" : status?.level === "near" ? "warning" : null;
  const label = scope === "thread" ? "Budget" : "7-day budget";
  return (
    <div
      className="flex min-w-0 flex-col gap-1 text-xs"
      aria-label={
        total === null
          ? `${label}: ${formatTokens(limit)} tokens`
          : `${label}: ${formatTokens(total)} of ${formatTokens(limit)} tokens`
      }
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        <span
          className={cn(
            "font-medium tabular-nums",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : "text-foreground/80",
          )}
        >
          {total === null ? "…" : `${formatTokens(total)} of ${formatTokens(limit)} tokens`}
          {tone === "error" ? " · over" : tone === "warning" ? " · near" : ""}
        </span>
      </div>
      <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20">
        {status !== null && status.ratio > 0 ? (
          <span
            className={cn(
              "absolute inset-y-0 left-0 rounded-full",
              tone === "error"
                ? "bg-error"
                : tone === "warning"
                  ? "bg-warning"
                  : "bg-foreground/80",
            )}
            style={{ width: `max(${Math.min(100, status.ratio * 100)}%, 6px)` }}
          />
        ) : null}
      </span>
    </div>
  );
}

function BudgetEditor({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  readonly initial: number | null;
  readonly busy: boolean;
  readonly onSave: (limitTokens: number) => void;
  readonly onCancel: () => void;
}) {
  const [text, setText] = useState(initial === null ? "" : tokenLimitInputText(initial));
  const parsed = parseTokenLimit(text);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Input
        size="compact"
        inputMode="decimal"
        aria-label="Token budget, such as 500k or 2M"
        placeholder="e.g. 2M"
        className="w-24"
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !busy && parsed !== null) onSave(parsed);
          if (event.key === "Escape") onCancel();
        }}
      />
      {USAGE_BUDGET_PRESETS.map((preset) => (
        <Button key={preset} size="xs" variant="outline" onClick={() => setText(preset)}>
          {preset}
        </Button>
      ))}
      <Button size="xs" disabled={busy || parsed === null} onClick={() => parsed && onSave(parsed)}>
        Save
      </Button>
      <Button size="xs" variant="ghost-muted" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
