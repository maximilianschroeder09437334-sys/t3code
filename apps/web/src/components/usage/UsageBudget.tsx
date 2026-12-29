import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";
import {
  holdsChainBudget,
  pickUsageBudgetStatus,
  usageBudgetLimit,
  usageBudgetPatch,
  usageBudgetStatusInput,
  usageBudgetSummary,
} from "@t3tools/client-runtime/state/usage-budget";
import {
  parsePercentLimit,
  percentLimitInputText,
  USAGE_BUDGET_PRESETS,
  type UsageBudgetScope,
  usageBudgetKey,
} from "@t3tools/shared/usageBudget";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { T, useGT, useMessages } from "gt-react";

/** The server keeps budgets for every device; they only warn and never block a turn. */
function useUsageBudget(environmentId: EnvironmentId, scope: UsageBudgetScope, id: string) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ownKey = usageBudgetKey(scope, id);
  const budgets = settings?.usageBudgets ?? {};

  return {
    ownLimit: budgets[ownKey]?.limitPercent ?? null,
    budgets,
    supported: config?.environment.capabilities.usageBudgets === true,
    canWrite,
    busy,
    failed,
    /** A chain's budget lives under its root thread, which only the server status names. */
    save: async (patch: ReturnType<typeof usageBudgetPatch>) => {
      if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
      setBusy(true);
      setFailed(false);
      const result = await update({
        environmentId,
        input: { patch: { usageBudgets: patch } },
      });
      setBusy(false);
      setFailed(result._tag !== "Success");
      return result._tag === "Success";
    },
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
  const budget = useUsageBudget(environmentId, scope, id);
  if (!budget.supported) return null;
  // A list shows a chain's meter once, on its live head, wherever the budget was saved.
  if (!offerSet && scope === "thread") {
    if (!Object.keys(budget.budgets).some((key) => key.startsWith("thread:"))) return null;
    return <ChainHeadBudget environmentId={environmentId} id={id} budget={budget} />;
  }
  if (budget.ownLimit === null && !(budget.canWrite && offerSet)) return null;
  return <UsageBudgetBody environmentId={environmentId} scope={scope} id={id} budget={budget} />;
}

function ChainHeadBudget({
  environmentId,
  id,
  budget,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly budget: ReturnType<typeof useUsageBudget>;
}) {
  const result = useAtomValue(serverEnvironment.usageBudgetStatus({ environmentId, input: {} }));
  if (
    !holdsChainBudget(
      AsyncResult.getOrElse(result, () => null),
      id,
    )
  )
    return null;
  return <UsageBudgetBody environmentId={environmentId} scope="thread" id={id} budget={budget} />;
}

function UsageBudgetBody({
  environmentId,
  scope,
  id,
  budget: { budgets, canWrite, busy, failed, save },
}: {
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  readonly budget: ReturnType<typeof useUsageBudget>;
}) {
  const gt = useGT();
  const result = useAtomValue(
    serverEnvironment.usageBudgetStatus({
      environmentId,
      input: usageBudgetStatusInput(scope, id),
    }),
  );
  const status = pickUsageBudgetStatus(
    AsyncResult.getOrElse(result, () => null),
    scope,
  );
  // A chain stores its budget under its root thread; the status names it.
  const key = status?.key ?? usageBudgetKey(scope, id);
  const limit = usageBudgetLimit(budgets, key, status);
  // Until the status names the chain root, a save would land under the wrong key.
  const ready = scope === "project" || status !== null;
  const [editing, setEditing] = useState(false);
  const noun = scope === "thread" ? "budget" : "weekly budget";

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <BudgetMeter scope={scope} status={status} limit={limit} />
      {editing ? (
        <BudgetEditor
          initial={limit}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={async (next) => {
            if (await save(usageBudgetPatch(key, next, status))) setEditing(false);
          }}
        />
      ) : canWrite ? (
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={busy || !ready}
            onClick={() => setEditing(true)}
          >
            {limit === null ? gt`Set ${{ noun }}` : gt`Change`}
          </Button>
          {limit === null ? null : (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={busy || !ready}
              onClick={() => void save(usageBudgetPatch(key, null, status))}
            >
              <T>Clear</T>
            </Button>
          )}
        </div>
      ) : null}
      {failed ? (
        <span className="text-xs text-error-foreground">
          <T>Could not save the budget.</T>
        </span>
      ) : null}
    </div>
  );
}

function BudgetMeter({
  scope,
  status,
  limit,
}: {
  readonly scope: UsageBudgetScope;
  readonly status: UsageBudgetStatus | null;
  readonly limit: number | null;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const summary = usageBudgetSummary(scope, status, limit, resolveMessage);
  const tone = summary.level === "over" ? "error" : summary.level === "near" ? "warning" : null;
  const label = scope === "thread" ? gt`Budget` : gt`Weekly budget`;
  const text = [summary.text, summary.detail].filter(Boolean).join(" · ");
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs" aria-label={`${label}: ${text}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">{limit === null ? gt`Usage` : label}</span>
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
          {text}
          {tone === "error" ? gt` · over` : tone === "warning" ? gt` · near` : ""}
        </span>
      </div>
      {summary.leftRatio === null ? null : (
        <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20">
          {summary.leftRatio > 0 ? (
            <span
              className={cn(
                "absolute inset-y-0 left-0 rounded-full",
                tone === "error"
                  ? "bg-error"
                  : tone === "warning"
                    ? "bg-warning"
                    : "bg-foreground/80",
              )}
              style={{ width: `max(${summary.leftRatio * 100}%, 6px)` }}
            />
          ) : null}
        </span>
      )}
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
  readonly onSave: (limitPercent: number) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState(initial === null ? "" : percentLimitInputText(initial));
  const parsed = parsePercentLimit(text);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Input
        size="compact"
        inputMode="decimal"
        aria-label={gt`Budget as a percent of the weekly limit, such as 5%`}
        placeholder="e.g. 5%"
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
        <T>Save</T>
      </Button>
      <Button size="xs" variant="ghost-muted" onClick={onCancel}>
        <T>Cancel</T>
      </Button>
    </div>
  );
}
